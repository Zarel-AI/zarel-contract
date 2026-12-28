// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What a member chain's base names: the ONE resolver of `<base>.<field>` (FR-010).
 *
 * A base is, in this order:
 *   - a reserved root: `persisted` (the record before the write), `actor` (who writes it), `written` (the written
 *     record, inside a lookup's filter). Reserved words, so no field and no entity is ever named one;
 *   - a field of the entity the expression is declared on: a `reference` or `reference[]` field reaches the record
 *     it points at, any other field is the record's own value;
 *   - a single-record entity (`records.single`), read by its name: the one live record of that entity, or nothing.
 *
 * A name that is both a field of the declaring entity and a single-record entity has two meanings. It is never
 * resolved by precedence: it answers `ambiguous`, which publish refuses naming both.
 *
 * Every site that resolves a base asks this function (`a-member-base-is-resolved-only-by-rootOf`): the publish
 * validator, the type scope, the computed reach, the personal-read walk, the disclosure rule, the census of a new
 * check and the runtime that preloads what an expression reads. Whether a SITE admits a root is the site profile's
 * (`memberBases`), applied here by {@link admitsMemberRoot}.
 *
 * Layer 0: the catalog arrives as data, in the shape every catalog of the engine already has (an entity's name, its
 * fields with their type and reference target, and its `records` block). Which field types reach records is the field
 * types' to say, never this kernel's: it arrives INJECTED, as {@link RootScope.reachOf} (`recordReachOf`,
 * `@zarel-ai/contract-model/field-types`).
 */

import { ACTOR_BASE, PERSISTED_BASE, type RootProfile } from './scope-profile.js';
import { AS_OF_NAME, WRITTEN_ROOT } from './expression-ast.js';

/** A field, as a base is resolved against it. */
export interface RootField {
    readonly name: string;
    readonly type: string;
    readonly references?: string | undefined;
}

/** An entity of the catalog, as a base is resolved against it. */
export interface RootEntity<F extends RootField = RootField> {
    readonly name: string;
    readonly fields: ReadonlyArray<F>;
    /** `entities[].records`: `single` is what makes the entity readable by its name. */
    readonly records?: { readonly single?: boolean | undefined } | null | undefined;
}

/** How many records a field of a type reaches: one (a reference), many (a list of them), or none (`undefined`). */
export type RecordReachOf = (type: string) => 'one' | 'many' | undefined;

/**
 * Where a base is resolved: the entity the expression is declared on (none at a site with no record), the catalog,
 * and which field types reach records.
 */
export interface RootScope<E extends RootEntity> {
    readonly entity: E | undefined;
    readonly catalog: ReadonlyArray<E>;
    readonly reachOf: RecordReachOf;
}

type FieldOf<E> = E extends RootEntity<infer F> ? F : never;

/** What a base names. */
export type Root<E extends RootEntity> =
    | { readonly kind: 'own'; readonly field: FieldOf<E> }
    /**
     * A field that reaches records: one (`many: false`, a reference) or a list of them. `target` is absent when the
     * catalog does not hold the entity it names.
     */
    | { readonly kind: 'link'; readonly field: FieldOf<E>; readonly many: boolean; readonly target: E | undefined }
    | { readonly kind: 'single'; readonly entity: E }
    /** `persisted`: the record as it stood before the write. Named apart from the token, which has one home. */
    | { readonly kind: 'prior' }
    | { readonly kind: 'actor' }
    /** `as_of`: the day a computed field is read for. */
    | { readonly kind: 'as-of' }
    | { readonly kind: 'written' }
    /** A field of the declaring entity AND a single-record entity: refused at publish, never resolved by precedence. */
    | { readonly kind: 'ambiguous'; readonly field: FieldOf<E>; readonly entity: E }
    | { readonly kind: 'unresolved' };

/** Whether an entity holds at most one live record, and so is readable by its name. */
export function isSingleRoot(entity: RootEntity): boolean {
    return entity.records?.single === true;
}

/**
 * What `base` names in `scope`. `readsSingle` is whether the site reads a single-record entity by its name at all:
 * where it does not, a name is only ever a field, and a single-record entity of that name is not a second meaning.
 */
export function rootOf<E extends RootEntity>(scope: RootScope<E>, base: string, readsSingle = true): Root<E> {
    if (base === PERSISTED_BASE) return { kind: 'prior' };
    if (base === ACTOR_BASE) return { kind: 'actor' };
    if (base === AS_OF_NAME) return { kind: 'as-of' };
    if (base === WRITTEN_ROOT) return { kind: 'written' };
    const field = scope.entity?.fields.find((f) => f.name === base) as FieldOf<E> | undefined;
    const single = readsSingle ? scope.catalog.find((e) => e.name === base && isSingleRoot(e)) : undefined;
    if (field !== undefined && single !== undefined) return { kind: 'ambiguous', field, entity: single };
    if (field !== undefined) {
        const reach = scope.reachOf(field.type);
        if (reach !== undefined) {
            return { kind: 'link', field, many: reach === 'many', target: scope.catalog.find((e) => e.name === field.references) };
        }
        return { kind: 'own', field };
    }
    if (single !== undefined) return { kind: 'single', entity: single };
    return { kind: 'unresolved' };
}

/**
 * The entity a member chain on `root` reads a field of: a single `reference` field's target, or a single-record
 * entity. `undefined` for any other root.
 */
export function entityReachedBy<E extends RootEntity>(root: Root<E>): E | undefined {
    if (root.kind === 'single') return root.entity;
    if (root.kind === 'link' && !root.many) return root.target;
    return undefined;
}

/**
 * Whether a CLOSED profile admits a member chain on `root` beyond its named bases: a single `reference` field of the
 * owning entity when the profile declares `link`, a single-record entity when it declares `single`.
 */
export function admitsMemberRoot<E extends RootEntity>(roots: Extract<RootProfile, { kind: 'closed' }>, root: Root<E>): boolean {
    if (root.kind === 'single') return roots.memberBases.has('single');
    if (root.kind === 'link') return roots.memberBases.has('link') && !root.many;
    return false;
}

/** Whether a closed profile admits any member chain beyond its named bases. */
export function admitsAnyMemberRoot(roots: Extract<RootProfile, { kind: 'closed' }>): boolean {
    return roots.memberBases.size > 0;
}

/** What `base` names at a CLOSED site: {@link rootOf}, reading a single-record entity only where the profile admits one. */
export function closedRootOf<E extends RootEntity>(
    roots: Extract<RootProfile, { kind: 'closed' }>,
    scope: RootScope<E>,
    base: string,
): Root<E> {
    return rootOf(scope, base, roots.memberBases.has('single'));
}

/** What a closed site admits as a member chain's base beyond its named bases, in an author's words. */
export function describeMemberBases(roots: Extract<RootProfile, { kind: 'closed' }>): string {
    return [
        ...(roots.memberBases.has('link') ? ['a single reference field of this entity'] : []),
        ...(roots.memberBases.has('single') ? ['a single-record entity'] : []),
    ].join(' or ');
}

/** The refusal of a base with two meanings, naming both. */
export function ambiguousRootClause(base: string, declaring: string): string {
    return `'${base}' names both a field of '${declaring}' and the single-record entity '${base}': rename one, `
        + 'because an expression never chooses between them';
}
