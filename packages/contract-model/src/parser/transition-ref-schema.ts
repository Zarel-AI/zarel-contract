// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// ============================================================================
// ONE SPELLING OF A TRANSITION REFERENCE
// ============================================================================
//
// A LEAF module (zod + `./common.js` only). A transition is `from -> to` of a field's state. The grant's
// `transitions:` qualifier and a check's `transition:` both write the string `a->b` (the pair `[a, b]` is no longer
// accepted): this schema reads it into the pair once, so no reader parses a spelling itself. A state is a slug (`[a-z][a-z0-9_]*`), which can hold neither `-` nor `>`, so `a->b` splits
// unambiguously on its one arrow.

import { z } from 'zod';

import { SlugSchema } from './common.js';

/** The arrow between the two states of the string spelling. */
export const TRANSITION_ARROW = '->';

export type TransitionEndpoints = readonly [from: string, to: string];

const TransitionStringSchema = z.string().transform((raw, ctx): TransitionEndpoints => {
    const parts = raw.split(TRANSITION_ARROW);
    const [from, to] = parts;
    if (parts.length !== 2 || from === undefined || to === undefined) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `a transition is written "<from>${TRANSITION_ARROW}<to>" — got "${raw}"` });
        return z.NEVER;
    }
    return [from, to];
});

const TransitionPairSchema = z.tuple([SlugSchema, SlugSchema]);

/** A transition reference as authored: the string `<from>-><to>`, the ONE spelling (the pair `[a, b]` is gone). Parsed it is the `[from, to]` pair, whose two states are slugs. */
export const TransitionEndpointsSchema = TransitionStringSchema.pipe(TransitionPairSchema);

// ----------------------------------------------------------------------------
// The FIELD-QUALIFIED reference a grant writes: `<field>.<from>-><to>` (T19b-2)
// ----------------------------------------------------------------------------
// Two fields of one entity may each declare `open->closed`, and a grant naming one must open only it, so a grant's
// `transitions:` entry names its field. A field name holds no `.` (a `.` is a path step in a reference), so the reference
// splits on its first one.

/** The separator between a field and its transition in a grant's reference. */
export const TRANSITION_FIELD_SEPARATOR = '.';

export interface TransitionRef {
    readonly field: string;
    readonly from: string;
    readonly to: string;
}

/** The ONE spelling of a transition's reference from its parts: `<field>.<from>-><to>`. Every reader builds it here and never by hand. */
export function transitionRefOf(field: string, from: string, to: string): string {
    return `${field}${TRANSITION_FIELD_SEPARATOR}${from}${TRANSITION_ARROW}${to}`;
}

const FieldQualifiedStringSchema = z.string().transform((raw, ctx): { field: string; transition: string } => {
    const cut = raw.indexOf(TRANSITION_FIELD_SEPARATOR);
    if (cut <= 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `a transition is written "<field>${TRANSITION_FIELD_SEPARATOR}<from>${TRANSITION_ARROW}<to>" — got "${raw}"` });
        return z.NEVER;
    }
    return { field: raw.slice(0, cut), transition: raw.slice(cut + 1) };
});

/** A grant's transition reference as authored, read once into its field and states. */
export const TransitionRefSchema = FieldQualifiedStringSchema
    .pipe(z.object({ field: SlugSchema, transition: TransitionEndpointsSchema }))
    .transform(({ field, transition }): TransitionRef => ({ field, from: transition[0], to: transition[1] }));

/** The field and states of a reference already held as a string, `undefined` for a malformed one: the ONE reader a runtime check of a trigger or a grant calls. */
export function parseTransitionRef(ref: string): TransitionRef | undefined {
    const parsed = TransitionRefSchema.safeParse(ref);
    return parsed.success ? parsed.data : undefined;
}

/** What a stored grant says of the transitions of its state fields: the entry per field (the bare name: every one; else the references). */
type StoredTransitions = { readonly fields?: readonly string[] | null; readonly transitions?: readonly string[] | null };

/**
 * WHO TAKES A TRANSITION, the one rule: an `update` grant opens the transition `ref` (`<field>.<from>-><to>`) when its
 * entry for the field selects it. A grant that keeps every field (`fields: { kind: all }`, stored `fields` NULL) selects every
 * transition of every field; one that lists fields selects the transitions its entry for the state field names — the bare field is every
 * one, a reference is that one — and a state field it lists with no entry opens none: there is no default to read. Grants are never
 * combined piecewise. The write floor, the due clock's roster and the catalog's menu all ask it. A
 * reference that does not read as a transition is opened by no grant.
 */
export function grantOpensTransition(grant: StoredTransitions, ref: string): boolean {
    const parsed = parseTransitionRef(ref);
    if (parsed === undefined) return false;
    if (grant.fields == null) return true;
    return grant.fields.includes(parsed.field) && (grant.transitions?.includes(parsed.field) === true || grant.transitions?.includes(ref) === true);
}

/**
 * WHO DECIDES a transition's approval: an `approve` grant decides `ref` when its `transitions` selector selects it — NULL is every
 * transition, `[]` none, else the entries of the fields it names (the bare field: every transition of it).
 */
export function grantDecidesTransition(grant: { readonly transitions?: readonly string[] | null }, ref: string): boolean {
    const parsed = parseTransitionRef(ref);
    if (parsed === undefined) return false;
    if (grant.transitions == null) return true;
    return grant.transitions.includes(parsed.field) || grant.transitions.includes(ref);
}
