// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Trace observability domain types
 *
 * A Trace is a single agent invocation (conversation-turn dispatch or action dispatch)
 * with a stable `trace_id` correlating every audit-bearing event the dispatch
 * produces. Wire shape is returned by `GET /v1/runtime/traces/{trace_id}` and
 * consumed by the `zarel trace get` CLI command.
 */

import { z } from 'zod';

// ============================================================================
// ENUMS
// ============================================================================

/**
 * `unknown`: an external effect was sent and no answer established whether it took place,
 * so it may have been carried out — never to be retried as if it were `refused` or `failed`.
 */
export const TraceOutcomeSchema = z.enum(['executed', 'refused', 'awaiting_human_decision', 'failed', 'unknown']);
export type TraceOutcome = z.infer<typeof TraceOutcomeSchema>;

export const TraceStageSchema = z.enum([
    'topic_gate',
    'intent_scoring',
    'envelope',
    'gatekeeper',
    'preconditions',
    'hitl',
    'execution',
    'audit',
]);
export type TraceStage = z.infer<typeof TraceStageSchema>;

// ============================================================================
// TRACE EVENT
// ============================================================================

export const TraceEventErrorSchema = z.object({
    code: z.string(),
    message: z.string(),
});

export const TraceEventSchema = z.object({
    type: z.string(),
    timestamp: z.iso.datetime(),
    stage: TraceStageSchema,
    data: z.record(z.string(), z.unknown()).default({}),
    error: TraceEventErrorSchema.nullable().optional(),
});
export type TraceEvent = z.infer<typeof TraceEventSchema>;

// ============================================================================
// TRACE
// ============================================================================

export const TraceUserRefSchema = z.object({
    user_name: z.string(),
    roles: z.array(z.string()).readonly(),
});

/**
 * WHICH WINDOW a trace's `started_at` / `completed_at` / `duration_ms` were measured over.
 *
 * The listing and the single-trace read answer DIFFERENT questions about the same trace,
 * on purpose, and used to answer them without saying which. Measured example: a user asks
 * at 10:00:00, the assistant replies at 10:00:06, and the write it triggered finishes its
 * webhook retry at 10:00:40. The list reported 6 s; opening that trace reported 40 s. Both
 * are true and neither said so, which is the whole defect — an operator comparing them
 * could only conclude that one was broken.
 *
 * - `anchor_evidence` — the span of the trace's ANCHORING evidence: its conversation
 *   turns, or for a REST-only governed write its gatekeeper verdicts. Answers "how long
 *   did the caller wait". This is what the LISTING reports, and it is why a late webhook
 *   retry cannot make a fast conversation look slow in a page an operator scans.
 * - `all_evidence` — the span of EVERY recorded event, including record writes,
 *   governance verdicts and event deliveries. Answers "how long until everything this
 *   request caused had settled". This is what the single-trace read reports, and it must:
 *   that view LISTS those events, so a narrower window would show events occurring after
 *   the trace's own `completed_at`.
 *
 * REQUIRED, not optional. The compiler enumerates PRODUCERS of a required field; an
 * optional one would let a third surface ship a duration that declares nothing, which is
 * the state this exists to end.
 */
export const TraceDurationBasisSchema = z.enum(['anchor_evidence', 'all_evidence']);

export const TraceSchema = z.object({
    trace_id: z.string().regex(/^trc_[0-9A-HJKMNP-TV-Z]{26}$/),
    tenant: z.string(),
    session_key: z.string().nullable(),
    parent_trace_id: z.string().regex(/^trc_[0-9A-HJKMNP-TV-Z]{26}$/).nullable(),
    spec_version: z.string(),
    spec_hash: z.string(),
    user: TraceUserRefSchema.nullable(),
    flow: z.string().nullable(),
    started_at: z.iso.datetime(),
    completed_at: z.iso.datetime().nullable(),
    duration_ms: z.number().int().nonnegative().nullable(),
    /** Always `all_evidence` here — this view lists the events, so its window must cover them. */
    duration_basis: TraceDurationBasisSchema,
    outcome: TraceOutcomeSchema,
    events: z.array(TraceEventSchema).readonly(),
});
export type Trace = z.infer<typeof TraceSchema>;

// ============================================================================
// TRACE SUMMARY (for `GET /v1/runtime/traces` query results)
// ============================================================================

export const TraceSummarySchema = z.object({
    trace_id: z.string().regex(/^trc_[0-9A-HJKMNP-TV-Z]{26}$/),
    started_at: z.iso.datetime(),
    completed_at: z.iso.datetime().nullable(),
    flow: z.string().nullable(),
    user_name: z.string().nullable(),
    duration_ms: z.number().int().nonnegative().nullable(),
    /** Always `anchor_evidence` here, so one late delivery cannot make a fast
     *  conversation look slow in a page an operator scans for slow ones. */
    duration_basis: TraceDurationBasisSchema,
    outcome: TraceOutcomeSchema,
});
export type TraceSummary = z.infer<typeof TraceSummarySchema>;

// ============================================================================
// QUERY FILTERS
// ============================================================================

export const TraceQueryFilterSchema = z.object({
    flow: z.string().optional(),
    user: z.string().optional(),
    from: z.iso.datetime().optional(),
    to: z.iso.datetime().optional(),
    outcome: TraceOutcomeSchema.optional(),
    limit: z.number().int().min(1).max(500).default(50),
    cursor: z.string().optional(),
});
export type TraceQueryFilter = z.infer<typeof TraceQueryFilterSchema>;
