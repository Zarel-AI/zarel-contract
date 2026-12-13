// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Receipt — the end-user-facing, normalized governance receipt.
 *
 * One stable, privacy-preserving DTO over the three append-only audit
 * row-tables (`topic_refusals/audit`, `binding_violations/audit`,
 * `validation_violations/audit`). Discriminated by
 * `signal`; carries a composite, union-unique `id` (`<signal>:<uuid>`), the
 * request correlation `trace_id`, a non-reversible `proof` (hash + masked value
 * + contract version, present per signal), and a per-signal `detail`. NEVER the
 * raw offending value (it is never stored) and NEVER `tenant_name` (always the
 * caller's tenant). Produced by `receipt-normalize.ts` and served by the
 * self-scoped `GET /runtime/receipts` (no `view_traces` — the caller's own
 * data). Distinct from the operator audit row DTOs in `audit.ts`.
 */

import { z } from 'zod';
import { BindingModeSchema, TopicRefusalReasonSchema } from './audit.js';

export const ReceiptSignalSchema = z.enum([
    'refusal',
    'binding_violation',
    'validation_violation',
]);
export type ReceiptSignal = z.infer<typeof ReceiptSignalSchema>;

// Non-reversible registration proof. Presence is per signal: refusal → all
// three, masked and version alone once the turn period took the message; binding → digest + masked, masked alone for a `personal` field; validation → none (its proof is rule + details).
const ReceiptProofSchema = z.object({
    input_digest: z.string().optional(),
    input_masked: z.string().optional(),
    contract_version: z.number().int().optional(),
});

export const ReceiptSchema = z.discriminatedUnion('signal', [
    z.object({
        id: z.string(),
        signal: z.literal('refusal'),
        created_at: z.iso.datetime(),
        trace_id: z.string(),
        proof: ReceiptProofSchema,
        detail: z.object({
            kind: z.literal('refusal'),
            category: z.string(),
            reason: TopicRefusalReasonSchema,
            verdict: z.string(),
            confidence: z.number().nullable(),
            channel_name: z.string().nullable(),
            fallback_used: z.boolean(),
        }),
    }),
    z.object({
        id: z.string(),
        signal: z.literal('binding_violation'),
        created_at: z.iso.datetime(),
        trace_id: z.string(),
        proof: ReceiptProofSchema,
        detail: z.object({
            kind: z.literal('binding'),
            entity: z.string(),
            field: z.string(),
            binding_mode: BindingModeSchema,
            reason: z.string(),
            path_context: z.string().nullable(),
        }),
    }),
    z.object({
        id: z.string(),
        signal: z.literal('validation_violation'),
        created_at: z.iso.datetime(),
        trace_id: z.string(),
        proof: ReceiptProofSchema,
        detail: z.object({
            kind: z.literal('validation'),
            entity: z.string(),
            rule_name: z.string(),
            op: z.enum(['create', 'update', 'delete']),
            message_key: z.string(),
            details: z.record(z.string(), z.unknown()),
        }),
    }),
]);
export type Receipt = z.infer<typeof ReceiptSchema>;

export interface ReceiptListResponse {
    readonly items: ReadonlyArray<Receipt>;
    readonly next_cursor: string | null;
}
