// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// ============================================================================
// THE GO-AHEAD OF A CHECK
// ============================================================================
//
// A LEAF module on purpose (zod and the cron floor only): the check guard (`entity-schemas.ts`) and the MCP tool guard
// (`mcp-server-schemas.ts`) compose these keys, so no surface keeps a copy.
//
// One home for "someone gives the go-ahead before an act": the check, in two keys each of one type.
//   `approved_by`  — `nobody` (the default): the act is refused when the check's condition holds; `actor`: the person acting
//                    confirms their own act (refused with nobody present); `others`: `approvers` DISTINCT people sign first,
//                    whoever performs the act, the actor never counting. Who may sign is the `approve` grant naming the check.
//   `approvers`    — a whole number ≥ 1, only with `others`; default 1.
// The deadline and the reminder apply only with `others` and carry its root. A default is a value a contract can write:
// `approved_by: nobody` spells what "a guard with neither block is a deny" left unspellable. A transition carries no rule:
// what gates taking a transition is a check on `{ transition: <field>.<from>-><to> }`, and who may take it is an `update` grant.

import { z } from 'zod';

import { MIN_DUE_INTERVAL_SECONDS } from '../domain/cron.js';

/** A PostgreSQL INTEGER's ceiling: the deadline columns are INTEGER, so above it the write would fail there. */
const PG_INTEGER_MAX = 2_147_483_647;

/**
 * How long a write held for other people stands when its check declares no `approval_timeout_seconds`: a week, so a request
 * made on a Friday is not lost on Saturday and a signer who is away for a few days can still answer. The person confirming their
 * own write in front of them is not held for others and has the token's five minutes.
 */
export const APPROVAL_TIMEOUT_DEFAULT_SECONDS = 7 * 24 * 60 * 60;

/** The longest a contract may declare a hold to stand: thirty days. A decision is judged when it is made, so a longer wait is a stale question, not a slower one. */
export const APPROVAL_TIMEOUT_MAX_SECONDS = 30 * 24 * 60 * 60;

export const APPROVED_BY_VALUES = ['nobody', 'actor', 'others'] as const;
export type ApprovedBy = (typeof APPROVED_BY_VALUES)[number];

/** The go-ahead keys of a guard, shared by an entity's check and a tool's check so neither keeps its own copy. */
export const GO_AHEAD_FIELDS = {
    approved_by: z.enum(APPROVED_BY_VALUES, { error: 'approved_by is `nobody` (refused), `actor` (the person acting confirms) or `others` (other people sign)' }).optional(),
    approvers: z.number().int().min(1, 'approvers must be at least 1 — how many distinct people sign').max(PG_INTEGER_MAX).optional(),
    approval_timeout_seconds: z.number().int().min(1).max(APPROVAL_TIMEOUT_MAX_SECONDS, `approval_timeout_seconds is at most ${APPROVAL_TIMEOUT_MAX_SECONDS} (thirty days)`).optional(),
    approval_reminder_seconds: z.number().int().min(MIN_DUE_INTERVAL_SECONDS).max(PG_INTEGER_MAX).optional(),
};

export interface GoAhead {
    readonly approved_by?: ApprovedBy | undefined;
    readonly approvers?: number | undefined;
    readonly approval_timeout_seconds?: number | undefined;
    readonly approval_reminder_seconds?: number | undefined;
}

/** What a go-ahead may carry beside its `approved_by`: only `others` has signers, a deadline and a cadence. */
export function goAheadIssues(guard: GoAhead): ReadonlyArray<BlockIssue> {
    const issues: BlockIssue[] = [];
    if (guard.approved_by !== 'others') {
        for (const key of ['approvers', 'approval_timeout_seconds', 'approval_reminder_seconds'] as const) {
            if (guard[key] !== undefined) {
                issues.push({ path: [key], message: `${key} is only with \`approved_by: others\` — ${guard.approved_by === undefined ? 'the default is `nobody`, which asks no one' : `\`approved_by: ${guard.approved_by}\` has no signers, deadline or reminder`}` });
            }
        }
    }
    if (guard.approval_timeout_seconds !== undefined && guard.approval_reminder_seconds !== undefined
        && guard.approval_reminder_seconds >= guard.approval_timeout_seconds) {
        issues.push({
            path: ['approval_reminder_seconds'],
            message: `approval_reminder_seconds (${guard.approval_reminder_seconds}) must be shorter than approval_timeout_seconds `
                + `(${guard.approval_timeout_seconds}) — a reminder at or after the deadline is never sent`,
        });
    }
    return issues;
}

/** Whether a guard asks a human at all: its `approved_by` is `actor` or `others`. `nobody`, the default, refuses. */
export const asksAHuman = (guard: { readonly approved_by?: ApprovedBy | undefined }): boolean =>
    guard.approved_by === 'actor' || guard.approved_by === 'others';

export interface BlockIssue {
    readonly path: ReadonlyArray<string | number>;
    readonly message: string;
}

/** The old top-level keys of a guard, each with the key it moved to — a refused key names its successor. */
export const RETIRED_GUARD_KEYS: Readonly<Record<string, string>> = {
    effect: 'declare `approved_by: actor` or `approved_by: others` on the check; a check with none is `approved_by: nobody` (refused)',
    confirm_roles: 'moved to `approved_by: actor` (with `expression: not actor.has_role(\'<role>\')` to spare a role) and an `approve` grant (who signs)',
    timeout_seconds: 'moved to `approval_timeout_seconds` (with `approved_by: others`)',
    remind_every_seconds: 'moved to `approval_reminder_seconds` (with `approved_by: others`)',
};
