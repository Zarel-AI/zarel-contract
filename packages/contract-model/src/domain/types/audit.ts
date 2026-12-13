// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Audit log read-surface domain types.
 *
 * Read-only DTOs over the two append-only, privacy-preserving audit row-tables:
 *   - `runtime."binding_violations/audit"` — blocked
 *     field-binding parameter-injection attempts.
 *   - `runtime."topic_refusals/audit"` — blocked regulatory-boundary
 *     hard refusals.
 *
 * Each row projects the stored columns: metadata + a digest + a deterministic
 * PII-masked value, opened from its envelope for a refusal and redacted once its
 * key is gone, and neither for a binding's `personal` field — NEVER the raw
 * offending value (it is never stored). `tenant_name` is not projected (always the
 * caller's tenant). Consumed by `GET /v1/runtime/audit/{log}` and the
 * `client.runtime.audit.list` / `zarel audit <log> list` surfaces.
 *
 * Distinct from the evidence endpoint, whose `{log}` is the event
 * hash-chains `state_machine | flows`.
 */

import { z } from 'zod';

// ============================================================================
// LOG DISCRIMINATOR
// ============================================================================

export const AuditLogNameSchema = z.enum(['binding_violations', 'topic_refusals']);

export const BindingModeSchema = z.enum(['bind', 'assert', 'immutable']);
export type BindingMode = z.infer<typeof BindingModeSchema>;

// 'unscored' is NOT a flavour of 'no_verdict'. `no_verdict` means the classifier
// FAILED; `unscored` means it answered, named a declared prohibited category, and
// omitted its score. Both fail closed and produce the identical user-visible refusal,
// so if the audit row cannot tell them apart an operator reading a wave of refusals
// pages the LLM provider while a successful classification is the real cause.
export const TopicRefusalReasonSchema = z.enum(['matched', 'no_verdict', 'unscored']);
export type TopicRefusalReason = z.infer<typeof TopicRefusalReasonSchema>;

// ============================================================================
// ROW DTOs (project the frozen table columns 1:1; no raw value)
// ============================================================================

export const BindingViolationAuditRowSchema = z.object({
    id: z.uuid(),
    entity: z.string(),
    field: z.string(),
    binding_mode: BindingModeSchema,
    reason: z.string(),
    input_digest: z.string().nullable(),
    input_masked: z.string(),
    path_context: z.string().nullable(),
    trace_id: z.string(),
    created_by: z.string(),
    created_at: z.iso.datetime(),
});
export type BindingViolationAuditRow = z.infer<typeof BindingViolationAuditRowSchema>;

export const TopicRefusalAuditRowSchema = z.object({
    id: z.uuid(),
    channel_name: z.string().nullable(),
    verdict: z.string(),
    category: z.string(),
    reason: TopicRefusalReasonSchema,
    confidence: z.number().nullable(),
    strategy: z.string().nullable(),
    fallback_used: z.boolean(),
    contract_version: z.number().int(),
    // Null once the turn period took what the message said; `input_masked` then reads redacted.
    input_digest: z.string().nullable(),
    input_masked: z.string(),
    latency_ms: z.number().int().nullable(),
    trace_id: z.string(),
    created_by: z.string(),
    created_at: z.iso.datetime(),
});
export type TopicRefusalAuditRow = z.infer<typeof TopicRefusalAuditRowSchema>;

// Blocked entity-validation-rule rows. Unlike the binding/
// topic rows there is no input hash/mask: a validation violation carries the rule
// identity + evaluated `details`, an author's expressions over the record, each
// rendered redacted when it reads a `personal` field (`REDACTED_PERSONAL_VALUE`).
// Consumed by the end-user receipts surface, not by the operator
// `GET /runtime/audit/:log` (whose `AuditLogNameSchema` stays two-log).
export const ValidationViolationAuditRowSchema = z.object({
    id: z.uuid(),
    entity: z.string(),
    rule_name: z.string(),
    op: z.enum(['create', 'update', 'delete']),
    message_key: z.string(),
    details: z.record(z.string(), z.unknown()),
    trace_id: z.string(),
    created_by: z.string(),
    created_at: z.iso.datetime(),
});
export type ValidationViolationAuditRow = z.infer<typeof ValidationViolationAuditRowSchema>;

// ============================================================================
// QUERY FILTERS (shared base + per-log fields)
// ============================================================================

const sharedAuditFilterShape = {
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    limit: z.number().int().min(1).max(500).default(50),
    cursor: z.string().optional(),
};

export const BindingViolationAuditFilterSchema = z.object({
    ...sharedAuditFilterShape,
    entity: z.string().optional(),
    field: z.string().optional(),
    binding_mode: BindingModeSchema.optional(),
});

export const TopicRefusalAuditFilterSchema = z.object({
    ...sharedAuditFilterShape,
    category: z.string().optional(),
    // `reason` and `category` do the real narrowing; `verdict` is retained for
    // forward-compatibility (currently single-valued — always 'hard_refusal').
    reason: TopicRefusalReasonSchema.optional(),
    verdict: z.string().optional(),
});

// ============================================================================
// PAGE RESPONSE
// ============================================================================

export interface AuditListResponse<Row> {
    readonly items: ReadonlyArray<Row>;
    readonly next_cursor: string | null;
}
