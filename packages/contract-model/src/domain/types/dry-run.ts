// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Dry-run domain types
 *
 * Async dry-run job state and report shapes. `DryRunJob` is what the polling
 * endpoint returns; `DryRunReport` is the completed quantitative output.
 */

import { z } from 'zod';
import { CONTRACT_SECTION_NAMES } from './authorization.js';
import type { PublicationDiff } from './publication.js';
import { TraceOutcomeSchema } from './trace.js';

// ============================================================================
// STATUS
// ============================================================================

export const DryRunStatusSchema = z.enum(['queued', 'running', 'completed', 'failed', 'cancelled']);

// ============================================================================
// CHANGE BREAKDOWN PER (from_outcome, to_outcome) CATEGORY
// ============================================================================

export const DryRunChangeBreakdownSchema = z.object({
    from_outcome: TraceOutcomeSchema,
    to_outcome: TraceOutcomeSchema,
    count: z.number().int().nonnegative(),
    cause: z.string(),
    // The rules that moved these traces, as the report's poller may read them: declaration names
    // and the floor's sentences, which a poller who may not read `entities` is not handed.
    rules: z.array(z.string()).readonly(),
    example_trace_ids: z.array(z.string()).max(5).readonly(),
});
export type DryRunChangeBreakdown = z.infer<typeof DryRunChangeBreakdownSchema>;

// ============================================================================
// UNKNOWN BUCKET (never silently dropped)
// ============================================================================

export const DryRunUnknownCauseSchema = z.enum([
    'intent_classification_unreusable',
    'external_tool_result_uncached',
    'reference_to_removed_feature',
    // The action reached no record: it was refused or rolled back, or its mirror rows are gone.
    'action_values_not_recorded',
    // A row the rule navigates to, which the mirror no longer holds as of that moment: the action's own values are not the gap.
    'referenced_row_unreadable',
    // A verdict that recorded no roles, and today's assignments are not the actor's then; a
    // flow's run or a channel's party acted as someone a trace does not carry.
    'actor_roles_not_recorded',
    // A rule reads a `personal` value. A dry run never opens one: its verdict would disclose it.
    'sealed_value_unreadable',
    // A rule reads a computed field that could not be computed over the values of that moment.
    'computed_value_unreadable',
    // A window limit's `over` record, or its aggregate, could not be read as of that moment.
    'window_rows_unreadable',
    // A rule's expression could not be evaluated over those values.
    'expression_unevaluable',
    // A rule reads a field the contract in force at that action did not declare, so nobody could have
    // set it: its `null` says nothing about the rule.
    'field_not_declared_then',
    // The rule changed and no evaluator exists for it here: the topic gate, an external tool, a transition's hold.
    'rule_not_replayable',
]);
export type DryRunUnknownCause = z.infer<typeof DryRunUnknownCauseSchema>;

export const DryRunUnknownSchema = z.object({
    cause: DryRunUnknownCauseSchema,
    count: z.number().int().nonnegative(),
    example_trace_ids: z.array(z.string()).max(5).readonly(),
});
export type DryRunUnknown = z.infer<typeof DryRunUnknownSchema>;

// ============================================================================
// AFFECTED USERS
// ============================================================================

export const DryRunAffectedUserSchema = z.object({
    user_name: z.string(),
    sessions_affected: z.number().int().positive(),
});
export type DryRunAffectedUser = z.infer<typeof DryRunAffectedUserSchema>;

// ============================================================================
// OPERATIONAL IMPLICATIONS
// ============================================================================

export const DryRunOperationalImplicationsSchema = z.object({
    estimated_additional_hitl_per_month: z.number().int().nonnegative(),
    required_roles: z.array(z.string()).readonly(),
});
export type DryRunOperationalImplications = z.infer<typeof DryRunOperationalImplicationsSchema>;

// ============================================================================
// REPLAY WINDOW
// ============================================================================

export const DryRunReplayWindowSchema = z.object({
    from: z.iso.datetime(),
    to: z.iso.datetime(),
});

// ============================================================================
// REPORT
// ============================================================================

/** The shape a report's `diff` holds: its hashes, and each change placed and summarised. */
const PublicationDiffShapeSchema = z.object({
    base_hash: z.string().nullable(),
    proposed_hash: z.string(),
    base_labels_hash: z.string().nullable(),
    proposed_labels_hash: z.string(),
    changes: z.array(z.object({
        section: z.enum(CONTRACT_SECTION_NAMES),
        path: z.string(),
        kind: z.enum(['added', 'removed', 'modified']),
        before: z.json(),
        after: z.json(),
        versioned: z.boolean(),
        human_summary: z.object({ en: z.string(), es: z.string() }),
    })),
    hidden_sections: z.array(z.enum(CONTRACT_SECTION_NAMES)),
});

/**
 * The shape IS the door's `PublicationDiff`, held by the compiler: a field `PublicationChange` gains
 * or renames fails to compile here until the shape follows it.
 */
function asPublicationDiff(diff: z.output<typeof PublicationDiffShapeSchema>): PublicationDiff {
    return diff;
}

export const DryRunReportSchema = z.object({
    tenant: z.string(),
    // What a publication of the proposal would change (ADR-0150 D1), computed by the publication door
    // when the dry-run is submitted.
    diff: PublicationDiffShapeSchema.transform(asPublicationDiff),
    replay_window: DryRunReplayWindowSchema,
    // `rules_unchanged` + `outcomes_unchanged` + `outcomes_changed`. A trace in `unknowns` is in none of them.
    sessions_evaluated: z.number().int().nonnegative(),
    // The proposal changes no rule that judged these traces, so nothing was re-evaluated.
    rules_unchanged: z.number().int().nonnegative(),
    // A rule that judged these traces changed, and re-evaluating it gave the outcome they had.
    outcomes_unchanged: z.number().int().nonnegative(),
    outcomes_changed: z.number().int().nonnegative(),
    // Record writes of the window no decision attests (a seed, a cascade, an internal sweep): no trace
    // holds them, so the replay did not judge them.
    writes_not_replayed: z.number().int().nonnegative(),
    change_breakdown: z.array(DryRunChangeBreakdownSchema).readonly(),
    affected_users: z.array(DryRunAffectedUserSchema).readonly(),
    unknowns: z.array(DryRunUnknownSchema).readonly(),
    operational_implications: DryRunOperationalImplicationsSchema,
    generated_at: z.iso.datetime(),
});
export type DryRunReport = z.infer<typeof DryRunReportSchema>;

// ============================================================================
// JOB
// ============================================================================

export const DryRunJobProgressSchema = z.object({
    traces_processed: z.number().int().nonnegative(),
    traces_total: z.number().int().nonnegative().nullable(),
});

export const DryRunJobFailureSchema = z.object({
    code: z.string(),
    message: z.string(),
});

export const DryRunJobSchema = z.object({
    tenant: z.string(),
    report_id: z.string().regex(/^rep_[0-9A-HJKMNP-TV-Z]{26}$/),
    status: DryRunStatusSchema,
    progress: DryRunJobProgressSchema.nullable().optional(),
    result: DryRunReportSchema.nullable().optional(),
    failure: DryRunJobFailureSchema.nullable().optional(),
    started_at: z.iso.datetime(),
    completed_at: z.iso.datetime().nullable(),
});
export type DryRunJob = z.infer<typeof DryRunJobSchema>;
