// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// ============================================================================
// FIELD TRANSITION SCHEMAS (field-level transitions)
// ============================================================================
//
// A LEAF module on purpose (imports zod + `./common.js` only). These schemas have
// two consumers on opposite sides of the package — the structural parser
// (`entity-schemas.ts`, apply time) and the management intent payload
// (`schemas/intent.ts`, staging time) — and `entity-schemas.ts` already imports
// `schemas/intent.js`, so a shared definition living in either of those files
// would cycle. Extracting it here is what lets BOTH consume the SAME value.
//
// That single source is the point. `schemas/intent.ts` previously carried a
// hand-maintained MIRROR of this file, and the mirror drifted exactly as a mirror
// does: it never gained `effect` / `confirm_roles` and still named the rule key
// `description` after the rename to `message`. An operator editing a transition
// through the contract assistant therefore staged a transition whose guard had been
// silently stripped — the fail-open-on-omission shape `.strict()` exists to
// prevent. A drift test would only have reported the divergence; one definition
// makes it unrepresentable.

import { STRICT_FIXED_SPAN_RE, fixedSpanMs } from '@zarel-ai/core';
import { z } from 'zod';

import { SlugSchema } from './common.js';
import { OpensSchema, operationIssues } from './payment-transition-schemas.js';
import { TRANSITION_ARROW } from './transition-ref-schema.js';

/**
 * A transition endpoint: a STATE NAME, which is a slug (`SlugSchema`) — the rule
 * `contract."entities/fields/transitions".from` / `.to` store under
 * (`CHECK (col ~ SLUG_PATTERN)`, `VARCHAR(64)`) and `FieldTransitionRepository` writes by.
 * One rule at the three layers, so what parses here is what the repository and the column take.
 *
 * NO NUMBER AND NO BOOLEAN. The schema used to coerce both to a string, for "a numeric field with
 * transitions": `0` became `"0"`, which no slug matches, so every such value was refused at the
 * repository or the column — the coercion's only reachable outputs were refusals. A field whose
 * values are not strings cannot declare transitions at all (`FieldSchema` refuses it, naming the
 * field type): a field with states stores them as slugs, an `enum` most often.
 *
 * `SlugSchema` also refuses `__`: a state is embedded in a transition's semantics `sub_name` as
 * `<field>__<from>__<to>` (contract."semantics/labels"), and `__` inside one would make that
 * encoding ambiguous.
 */
const TransitionEndpointSchema = SlugSchema;

/**
 * A 2026-12-07 ruling: a transition is NAMED by the move it makes: `name: <from>-><to>`, the one spelling every
 * reference to it uses (a grant's `transitions:`, a check's `on`, the semantic plane's key). The two states are slugs, which can hold
 * neither `-` nor `>`, so the one arrow splits it unambiguously. `from` and `to` are not keys of the transition any more:
 * they are what this schema derives from the name, once, so no reader splits a string itself.
 */
const TransitionNameSchema = z.string().transform((raw, ctx): { from: string; to: string } => {
    const parts = raw.split(TRANSITION_ARROW);
    const [from, to] = parts;
    const parsed = parts.length === 2 ? z.tuple([TransitionEndpointSchema, TransitionEndpointSchema]).safeParse([from, to]) : undefined;
    if (parsed === undefined || !parsed.success) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `a transition is named "<from>${TRANSITION_ARROW}<to>", two states that are slugs — got "${raw}"` });
        return z.NEVER;
    }
    return { from: parsed.data[0], to: parsed.data[1] };
});

/** The transition as authored, before its name is read into states: the schema whose keys are the language's. */
export const StateTransitionObjectSchema = z.object({
    name: TransitionNameSchema,
    // The transition IS the action: `as` names the named action that takes it (its entity, verb, state field
    // and from-states are the transition's own, so the action declares none of them), and `writes` lists the ONLY
    // other fields that may change on a write taking this transition. `writes: []` — the default — changes the state
    // field alone: closed by default, like a grant, and writable. Without repeats.
    as: SlugSchema.optional(),
    writes: z.array(SlugSchema)
        .refine((w) => new Set(w).size === w.length, 'writes must not repeat a field').default([]),
    requires_reason: z.boolean().optional(), // Force non-empty reason on this transition
    // The state's lifetime: the record leaves `from` this long after it entered it, taken by
    // the system as a schedule's occurrence is. A fixed-length ISO-8601 span — a month or a year has
    // no fixed length — that lasts longer than nothing.
    //
    // Or a lifetime the record itself carries: `{ field, unit }` reads the number in `field` when the record
    // ENTERS the state and takes the transition that many `unit`s later (a ticket's SLA is a column, not a constant).
    after: z.preprocess((a, ctx) => {
        if (typeof a === 'string') {
            ctx.addIssue({ code: 'custom', message: `after is a block: write \`after: { kind: span, span: ${a} }\``, path: [] });
            return z.NEVER;
        }
        return a;
    }, z.discriminatedUnion('kind', [
        // A block whose `kind` names it: `{ kind: span, span: P1D }`; the bare string is refused naming its successor (above).
        z.object({
            kind: z.literal('span'),
            // The stored column is `VARCHAR(16)` (`chk_transitions_after`): the width is the parser's, so a span too long is a 400 that names it.
            span: z.string().max(16, 'after.span must be at most 16 characters')
                .refine((a) => STRICT_FIXED_SPAN_RE.test(a) && fixedSpanMs(a) !== null,
                    'after.span must be a fixed-length ISO-8601 duration — weeks, days, hours, minutes or seconds (PT24H, P1D, P2W) that lasts longer than nothing; a year or a month has no fixed length'),
        }).strict(),
        // The number in `field` counts `unit`s: a fixed-length ISO-8601 span (`PT1M`, `PT1H`, `P1D`), as the literal form is (q-after-field-unit).
        z.object({
            kind: z.literal('field'),
            field: SlugSchema,
            unit: z.string().max(16, 'unit must be at most 16 characters')
                .refine((u) => STRICT_FIXED_SPAN_RE.test(u) && fixedSpanMs(u) !== null, 'unit must be a fixed-length ISO-8601 duration (PT1M, PT1H, P1D) that lasts longer than nothing'),
        }).strict(),
    ])).optional(),
    // A transition carries no rule: no `approval`, no `confirmation`. What gates taking it is a check on
    // `{ transition: <field>.<from>-><to> }` (`approved_by`), and WHO takes it is an `update` grant with `transitions:`;
    // an actor the grants do not let take it is refused, there is no implicit request. The retired keys are refused by name.
    // A transition opens an operation of an installed capability (`payment-transition-schemas.ts`): the transition's `to`
    // is the waiting state, and `outcomes` say where each result the capability reports leads. The platform derives the
    // transitions out of the waiting state and the grants that take them (`derive-operation-edges.ts`). At most one per transition.
    opens: OpensSchema.optional(),
    // NOTE (deliberate absence): a confirm transition carries NO `message` key. Unlike a
    // rule (which has no identity of its own), a transition IS a semantics element —
    // `transition` / <entity> / `<field>__<from>__<to>` — so its prompt is simply
    // its `description` in the `.i18n.<locale>.yaml` sibling, resolved server-side
    // exactly as `action.description` is the confirm prompt today. An explicit key
    // would be a second name for a thing that already has one.
// `.strict()`: this object silently DROPPED unknown keys.
// That is tolerable for a typo in a label; it is not tolerable for a guard —
// `efect: confirm` would have parsed clean, published clean, and left the transition
// ungated. A guard that fails open on a typo is worse than no guard.
}).strict().superRefine((t, ctx) => {
    // The system takes a timed transition, with nobody present: a payment block is driven by a person or a
    // provider, and a reason is one a person gives. Refused rather than left to wedge the record in its source state.
    if (t.after !== undefined && (t.requires_reason === true || t.opens !== undefined)) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'a transition with `after` is taken by the system and asks nobody: it declares no `opens` or `requires_reason` (the clock has no reason to give)',
            path: ['after'],
        });
    }
    // A timed transition from a state to itself moves nothing, so the record would still be in the state it armed for and the clock would take
    // the transition again every lifetime, forever.
    if (t.after !== undefined && t.name.from === t.name.to) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'a transition with `after` leaves its state: the two states of its name must differ', path: ['after'] });
    }
    // The arguments, the results and the confirmation an operation needs: the rules `operationIssues` states once.
    for (const { path, message } of operationIssues(t)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [...path] });
    }
});

/** A transition as the rest of the system reads it: its `name`, and the `from` and `to` derived from it once. */
export const StateTransitionSchema = StateTransitionObjectSchema.transform(({ name, ...rest }) => ({
    ...rest,
    name: `${name.from}${TRANSITION_ARROW}${name.to}`,
    from: name.from,
    to: name.to,
}));
