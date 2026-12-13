// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The flow-level constraint vocabulary — the single authority, in the shared kernel.
 *
 * It lives here rather than beside the flow types because BOTH sides need it: the contract parser
 * closes the vocabulary at authoring time, and the runtime seams (the admin collection routes, the
 * batch resource, the contract importer) must refuse the same values. A runtime package may not
 * import the authoring surface (projection closure), so a vocabulary reachable from only
 * one side would not be a single authority at all — it would be two lists waiting to disagree.
 */

import { z } from 'zod';
/**
 * The flow-level constraint vocabulary, as PAIRS — the single authority.
 *
 * `type` and `rule` are not independent alphabets. Every enforcer guards on the pair
 * (`audit-trail-verifier` on compliance+audit_trail), so a valid type carrying the wrong rule matches nothing and would
 * be accepted and silently ignored — the exact defect the closed vocabulary exists to end.
 * Validate the pair, never the halves alone.
 *
 * `CONSTRAINT_TYPES` and `CONSTRAINT_RULES` below are DERIVED from this table and keep their
 * published shape (other packages re-export them). Nothing here may be
 * hand-copied: a second list is free to disagree with the first, and eventually does.
 */
const CONSTRAINT_KIND_TABLE = {
    COMPLIANCE: { type: 'compliance', rule: 'audit_trail' },
} as const;

/**
 * Kinds that were declared once and are refused now, each with what replaced it, so an author
 * working from an older contract is pointed somewhere instead of told "not declared".
 *
 * `sla / priority_enforcement`: its only reader was a polling service nothing scheduled, so
 * a contract declaring an SLA got none. Time is declared with `schedules:` now, and what happens
 * when a slot comes is a `schedule.fired` rule.
 *
 * `data_privacy / pii_masking`: a regex masker over a flow step's output, bound by step name, which
 * no runtime path ever applied. A person's value is declared `personal` on its field, and that one
 * seam seals it in every output.
 */
const RETIRED_CONSTRAINT_KINDS: Readonly<Record<string, { readonly rule: string; readonly guidance: string }>> = {
    sla: {
        rule: 'priority_enforcement',
        guidance: 'it declared deadlines nothing enforced. Declare when to look with a `schedules:` entry, and what to '
            + 'do then with an `events.rules` entry on `system.event` / `schedule.fired` (and, for an approval, '
            + 'the transition\'s `approval.timeout_seconds`).',
    },
    data_privacy: {
        rule: 'pii_masking',
        guidance: 'it masked patterns in step outputs, and nothing applied it. Declare `personal: true` on the field '
            + 'that holds a person\'s value (and bind its `data_subject`): that one classification keeps the value '
            + 'out of every output, flow steps and replies included.',
    },
};

type ConstraintKindTable = typeof CONSTRAINT_KIND_TABLE;

// Values are READ from the table, so retyping a kind changes these with it. Only the KEYS are
// written here, and they are the published API shape rather than the vocabulary. Deriving these
// with `Object.fromEntries` needs an `as` to keep the literal types — and an `as` is exactly what
// would hide the one mistake worth catching (mapping `.rule` into the types object).
export const CONSTRAINT_TYPES = {
    COMPLIANCE: CONSTRAINT_KIND_TABLE.COMPLIANCE.type,
} as const;

export const CONSTRAINT_RULES = {
    AUDIT_TRAIL: CONSTRAINT_KIND_TABLE.COMPLIANCE.rule,
} as const;

// Compile-time proof, in `src/` deliberately: `isolatedModules: true` makes ts-jest transpile-only
// in this package, so a type-level assertion under `tests/` never fails.
//
// It binds the table to the PUBLISHED objects in both directions. A first version compared
// `keyof ConstraintKindTable` against a hand-written literal union — which meant the proof passed
// by agreeing with a THIRD list rather than with the exports it claims to guard: deleting `SLA`
// from `CONSTRAINT_TYPES` compiled cleanly, because the table still had the key. Comparing the two
// key sets to each other is the only version that catches the omission it is named for.
type _EveryKindIsPublishedAsType = keyof ConstraintKindTable extends keyof typeof CONSTRAINT_TYPES ? true : never;
type _NoExtraPublishedType = keyof typeof CONSTRAINT_TYPES extends keyof ConstraintKindTable ? true : never;
const _typesMatchTable: _EveryKindIsPublishedAsType & _NoExtraPublishedType = true;
void _typesMatchTable;

// `CONSTRAINT_RULES` is keyed by RULE name rather than by kind, so its key set cannot be compared
// to the table's. What matters is that every kind's rule is reachable, which the value-level
// mapping below asserts once, at module load, for the same cost as a comment.
const _publishedRules = new Set(Object.values(CONSTRAINT_RULES));
for (const kind of Object.values(CONSTRAINT_KIND_TABLE)) {
    if (!_publishedRules.has(kind.rule)) {
        throw new Error(
            `constraint vocabulary: kind "${kind.type}" declares rule "${kind.rule}", which `
            + 'CONSTRAINT_RULES does not publish. The two would disagree for every consumer '
            + 'reading the constants instead of the table.',
        );
    }
}

export type ConstraintType = ConstraintKindTable[keyof ConstraintKindTable]['type'];
export type ConstraintRule = ConstraintKindTable[keyof ConstraintKindTable]['rule'];

/** The declared kinds, as a list, for validators and gates that iterate the vocabulary. */
export const CONSTRAINT_KINDS: ReadonlyArray<{ readonly type: ConstraintType; readonly rule: ConstraintRule }> =
    Object.values(CONSTRAINT_KIND_TABLE);

const CONSTRAINT_TYPE_VALUES = CONSTRAINT_KINDS.map((k) => k.type);
const CONSTRAINT_RULE_VALUES = CONSTRAINT_KINDS.map((k) => k.rule);

/** `type` alone is in the vocabulary. Necessary, never sufficient — see `constraintPairError`. */
export const isConstraintType = (value: string): value is ConstraintType =>
    (CONSTRAINT_TYPE_VALUES as string[]).includes(value);

/** `rule` alone is in the vocabulary. Necessary, never sufficient. */
export const isConstraintRule = (value: string): value is ConstraintRule =>
    (CONSTRAINT_RULE_VALUES as string[]).includes(value);

/**
 * The one refusal message every seam shares, so a contract refused by file parse, by REST, or by
 * the batch resource is refused for the same reason in the same words.
 *
 * Returns `undefined` when the pair is a declared kind.
 */
/** The retirement message for a retired kind named by its type or its rule; `undefined` otherwise. */
const retiredMessage = (half: 'type' | 'rule', value: unknown): string | undefined => {
    const hit = Object.entries(RETIRED_CONSTRAINT_KINDS)
        .find(([type, kind]) => (half === 'type' ? type : kind.rule) === value);
    return hit ? `constraint type "${hit[0]}" was retired: ${hit[1].guidance}` : undefined;
};

// One wording per refusal, shared by the enums and by `constraintPairError`, so a contract refused
// by the file parser and the same contract refused by REST are refused in the SAME WORDS. Zod's own
// enum message names the accepted set but not the offending value, which is the half an author
// actually needs — they know what they typed is wrong, not what they typed.
// An ABSENT half is a different mistake from a wrong one, and must not be reported as
// `constraint type undefined is not declared` — an author reads that as "my value is wrong" and
// hunts for a typo in a field they never wrote. The custom `error` callback below replaces Zod's
// own missing-field message, so these have to carry both cases.
const unknownTypeMessage = (value: unknown): string => {
    if (value === undefined) return `constraint \`type\` is required. Accepted types: ${CONSTRAINT_TYPE_VALUES.join(', ')}.`;
    return retiredMessage('type', value)
        ?? `constraint type ${JSON.stringify(value)} is not declared. Accepted types: ${CONSTRAINT_TYPE_VALUES.join(', ')}.`;
};
const unknownRuleMessage = (value: unknown): string => {
    if (value === undefined) return `constraint \`rule\` is required. Accepted rules: ${CONSTRAINT_RULE_VALUES.join(', ')}.`;
    return retiredMessage('rule', value)
        ?? `constraint rule ${JSON.stringify(value)} is not declared. Accepted rules: ${CONSTRAINT_RULE_VALUES.join(', ')}.`;
};

export function constraintPairError(type: string, rule: string): string | undefined {
    if (!isConstraintType(type)) return unknownTypeMessage(type);
    if (!isConstraintRule(rule)) return unknownRuleMessage(rule);
    if (!CONSTRAINT_KINDS.some((k) => k.type === type && k.rule === rule)) {
        const expected = CONSTRAINT_KINDS.find((k) => k.type === type)?.rule;
        return `constraint type "${type}" does not carry rule "${rule}". `
            + `The declared kinds pair each type with exactly one rule; "${type}" pairs with "${expected}".`;
    }
    return undefined;
}

export const ConstraintTypeSchema = z.enum(
    CONSTRAINT_TYPE_VALUES as [ConstraintType, ...ConstraintType[]],
    { error: (issue) => unknownTypeMessage(issue.input) },
);
export const ConstraintRuleSchema = z.enum(
    CONSTRAINT_RULE_VALUES as [ConstraintRule, ...ConstraintRule[]],
    { error: (issue) => unknownRuleMessage(issue.input) },
);

/**
 * Pair check for any schema carrying both halves. Attach with `.superRefine`.
 *
 * A PARTIAL update carrying only one half is deliberately not refused here: the pair it would
 * produce depends on the stored row, which no request-body parser can see. That check belongs
 * where the existing row is in scope (the collection port's `update`).
 */
export const refineConstraintPair = (
    value: { readonly type?: unknown; readonly rule?: unknown },
    ctx: z.RefinementCtx,
): void => {
    if (typeof value.type !== 'string' || typeof value.rule !== 'string') return;
    const error = constraintPairError(value.type, value.rule);
    if (error) ctx.addIssue({ code: 'custom', message: error, path: ['rule'] });
};
