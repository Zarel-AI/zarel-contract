// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// ============================================================================
// A GRANT'S SELECTORS, authored and stored
// ============================================================================
//
// A contract writes what a grant keeps as selectors (`selector-schema.ts`), and a transition lives inside the field it moves:
//
//   update: { fields: { kind: only, only: [ { field: total }, { field: status, transitions: { kind: only, only: [ { transition: 'a->b' } ] } } ] } }
//
// The stored grant is flat: `fields` (the names; NULL for `{ kind: all }`, which is every field with every transition) and
// `transitions` (an entry per state field among them: the bare field name for every transition of it, or the references
// `<field>.<from>-><to>` it is confined to). This module is the ONE place the two forms meet; a reader of the stored form asks
// `grantOpensTransition` / `grantDecidesTransition` (`transition-ref-schema.ts`) and never reads the columns piecewise.
// A state field a grant keeps and declares no `transitions` for opens none: there is no default to read.
//
// `none` is stored as the empty list, which only an `approve` takes (it decides checks but no transition, or the reverse).

import { TRANSITION_FIELD_SEPARATOR } from '../../parser/transition-ref-schema.js';
import { selectAll, selectNone, only, type Selector } from '../../parser/selector-schema.js';
import { authoredTransitionsOf, type AuthoredTransition } from './authorization-conditions.js';

export type AuthoredField = Readonly<{ field: string; transitions?: Selector<AuthoredTransition> }>;
export type ApprovedField = Readonly<{ field: string; transitions: Selector<AuthoredTransition> }>;

/** A flat list a stored column holds, from a selector: `undefined` for `all` (NULL), the list for `only`, `[]` for `none`. */
export const storedList = <T>(selector: Selector<T> | undefined): ReadonlyArray<T> | undefined => {
    if (selector === undefined || selector.kind === 'all') return undefined;
    return selector.kind === 'only' ? selector.only : [];
};

/** The selector a stored list is written as: NULL is `all`, `[]` is `none`, a list is `only` it. */
export const selectorOfStored = <T>(list: ReadonlyArray<T> | null | undefined): Selector<T> => {
    if (list === undefined || list === null) return selectAll();
    return list.length === 0 ? selectNone() : only(list);
};

const refOf = (field: string, transition: string): string => `${field}${TRANSITION_FIELD_SEPARATOR}${transition}`;

/** The stored transitions of one field's selector: its bare name for every one, its qualified references for the listed. */
function storedEntriesOf(field: string, transitions: Selector<AuthoredTransition>): ReadonlyArray<AuthoredTransition> {
    if (transitions.kind === 'only') return transitions.only.map((entry) => ({ ...entry, transition: refOf(field, entry.transition) }));
    return transitions.kind === 'all' ? [{ transition: field }] : [];
}

/** What a stored `update`'s `fields` selector lowers to: the names, and the transition entries inside the fields that carry them. */
export function lowerFields(fields: Selector<AuthoredField> | undefined): { fields?: ReadonlyArray<string>; transitions?: ReadonlyArray<AuthoredTransition> } {
    if (fields === undefined || fields.kind !== 'only') return {};
    return {
        fields: fields.only.map((entry) => entry.field),
        ...(fields.only.some((entry) => entry.transitions !== undefined)
            ? { transitions: fields.only.flatMap((entry) => (entry.transitions === undefined ? [] : storedEntriesOf(entry.field, entry.transitions))) }
            : {}),
    };
}

/** What an `approve`'s `transitions` selector lowers to: NULL for every transition, `[]` for none, else the entries of the fields it names. */
export function lowerApproved(transitions: Selector<ApprovedField> | undefined): ReadonlyArray<AuthoredTransition> | undefined {
    if (transitions === undefined || transitions.kind === 'all') return undefined;
    if (transitions.kind === 'none') return [];
    return transitions.only.flatMap((entry) => storedEntriesOf(entry.field, entry.transitions));
}

/** The `fields` selector a stored `update` is written as: each name a block, a state field carrying the transitions its entry holds. */
export function liftFields(
    fields: ReadonlyArray<string> | null | undefined,
    transitions: ReadonlyArray<string> | null | undefined,
    conditions: Readonly<Record<string, unknown>> | undefined,
): Selector<AuthoredField> {
    if (fields === undefined || fields === null) return selectAll();
    const entries = authoredTransitionsOf(transitions ?? [], conditions);
    return only(fields.map((field): AuthoredField => {
        const own = entries.filter((entry) => entry.transition === field || entry.transition.startsWith(`${field}${TRANSITION_FIELD_SEPARATOR}`));
        if (own.length === 0) return { field };
        if (own.some((entry) => entry.transition === field)) return { field, transitions: selectAll() };
        return { field, transitions: only(own.map((entry) => ({ ...entry, transition: entry.transition.slice(field.length + 1) }))) };
    }));
}

/** The `transitions` selector a stored `approve` is written as, grouped by field in the order the references name them. */
export function liftApproved(
    transitions: ReadonlyArray<string> | null | undefined,
    conditions: Readonly<Record<string, unknown>> | undefined,
): Selector<ApprovedField> {
    if (transitions === undefined || transitions === null) return selectAll();
    if (transitions.length === 0) return selectNone();
    const entries = authoredTransitionsOf(transitions, conditions);
    const fields = [...new Set(entries.map((entry) => entry.transition.split(TRANSITION_FIELD_SEPARATOR)[0] as string))];
    return only(fields.map((field): ApprovedField => {
        const own = entries.filter((entry) => entry.transition === field || entry.transition.startsWith(`${field}${TRANSITION_FIELD_SEPARATOR}`));
        return own.some((entry) => entry.transition === field)
            ? { field, transitions: selectAll() }
            : { field, transitions: only(own.map((entry) => ({ ...entry, transition: entry.transition.slice(field.length + 1) }))) };
    }));
}
