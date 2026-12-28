// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A read-strategy computed field discloses what its expression projects, so the disclosure is
 * declared, never implied (maintainer ruling 2026-10-22).
 *
 * A computed field is evaluated over the contract's whole scope, whoever reads it: a navigation
 * (`plan.max_seats`), a single-record entity read by its name (`credit_policy.approval_ratio`, read
 * as a reference's target is), a forward aggregation over a `reference[]` and a reverse aggregation
 * (`users@client.count()`) read every row of the tenant they reach, and the holder entity's own
 * `read`/`list` grant decides who sees the value. So a reader of the holder that may NOT read a
 * reached entity whole — it has no `read` on it, only `owner`'s, or only under a non-empty `when` — sees a
 * value drawn from rows it cannot read. That is allowed only when the reader's grant on the holder
 * NAMES the field in its `fields`. A grant of every field would expose it without saying so, and the
 * publish is refused naming the field and the role. The author then lists the grant's fields: with
 * this one, a deliberate disclosure; without it, the reader never receives it, so there is nothing to
 * declare. A grant's `when` may name such a field and leave it out of the list: which rows it opens is
 * what the author wrote on the grant, as it is for a stored field.
 *
 * WHAT IS REACHED is transitive: a read-strategy field that reads a sibling read-strategy field
 * (`has_seat_capacity` → `user_count`), or a navigated target's read-strategy field
 * (`client.plan_code` → `plans`), reaches what that field reaches, because the runtime evaluates
 * it there too. A `strategy: write` field is not followed: publish holds it to its own record.
 *
 * WHO READS WHOLE is judged per role, statically: the role's own unconditioned `read` on the
 * target, or `public`'s, which every principal holds. `owner`'s grant on the target is owner-scoped
 * by definition, so it never makes a reader whole.
 *
 * WHICH CONTRACT is judged is the caller's. Over a document on its own, only what the
 * document carries is seen: a stored entity or grant an `upsert` fragment leaves out is not, so two
 * fragments could each pass and together store what this refuses as one document. A publish
 * therefore defers the document check (`effectiveContractRules: 'deferred'`) and runs this same
 * rule over the contract as it will be stored, read inside the import transaction after the write
 * (`ContractImportService`). That contract reaches the rule through `storedContractShapeOf`.
 *
 * Contract is Layer 0, so the walk is `@zarel-ai/expression-core`'s `extractDependencies` — the
 * same dependency set the expression validator resolves — and a target is resolved over what
 * that validator admits. An expression that does not parse is skipped here: refusing it is
 * the expression validator's job, and a second refusal of one fault is noise.
 */

import { ValidationError } from '@zarel-ai/core';
import { extractDependencies, parseExpression, rootOf, type FieldDependency } from '@zarel-ai/expression-core';
import { recordReachOf } from '../field-types/index.js';
import { iterateGrants, isGrantOfKind, type AuthorizationConfig, type AuthorizationGrant } from '../domain/types/authorization.js';
import { TRANSITION_CONDITIONS_KEY } from '../domain/types/authorization-conditions.js';
import type { PseudoRoleName } from './reserved-roles.js';

/** One field, as the rule reads it: its type, its reference target and its compute block. */
export interface DisclosureField {
    readonly name: string;
    readonly type: string;
    readonly references?: string | undefined;
    readonly compute?: { readonly expression: string; readonly strategy: string } | undefined;
}

/**
 * What the rule reads: every entity's fields and the role-centric `authorization:` list. A parsed
 * document (`SystemContract`) is one as it stands; a stored contract becomes one through
 * `storedContractShapeOf`.
 */
export interface DisclosureShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly fields: ReadonlyArray<DisclosureField>;
        /** A `single` entity is read by its name, and a computed field reading it reaches it (FR-010). */
        readonly records?: { readonly single?: boolean | undefined } | null | undefined;
    }>;
    readonly authorization?: AuthorizationConfig | undefined;
}

type Entity = DisclosureShape['entities'][number];
type Field = DisclosureField;

const OWNER: PseudoRoleName = 'owner';
const PUBLIC: PseudoRoleName = 'public';

/** The record actions that return a holder's fields to its reader. */
const READER_ACTIONS: ReadonlySet<string> = new Set(['read', 'list']);

/** An absent or empty `when` matches every row, the way the resolver evaluates it. */
function isUnconditioned(grant: AuthorizationGrant): boolean {
    // A transition's `when` qualifies taking one transition and never which rows the grant reaches.
    return grant.when === undefined || Object.keys(grant.when).every((key) => key === TRANSITION_CONDITIONS_KEY);
}

function isReadComputed(field: Field | undefined): field is Field & { readonly compute: NonNullable<Field['compute']> } {
    return field?.compute?.strategy === 'read';
}

/**
 * The entity a dependency reads: a reverse aggregation names its entity; anything else names a
 * reference field of the holder, or a single-record entity by its name (FR-010), which is read as a
 * reference's target is, so the same disclosure is owed for it. The expression validator refuses a
 * path rooted at any other name.
 */
function targetOf(dep: FieldDependency, holder: Entity, catalog: ReadonlyArray<Entity>): string | undefined {
    if (dep.entity === undefined) return undefined;
    if (dep.backRef !== undefined) return dep.entity;
    const root = rootOf({ entity: holder, catalog, reachOf: recordReachOf }, dep.entity);
    if (root.kind === 'link') return root.field.references;
    return root.kind === 'single' ? root.entity.name : undefined;
}

/** Every entity a read-strategy field reaches, transitively, keyed by entity name. */
function reachedEntities(
    holder: Entity,
    field: Field,
    entities: ReadonlyMap<string, Entity>,
): ReadonlySet<string> {
    const reached = new Set<string>();
    const visited = new Set<string>();
    const catalog = [...entities.values()];
    const visit = (entity: Entity, current: Field): void => {
        const key = `${entity.name}.${current.name}`;
        if (visited.has(key) || !isReadComputed(current)) return;
        visited.add(key);
        let deps: FieldDependency[];
        try {
            deps = extractDependencies(parseExpression(current.compute.expression));
        } catch {
            return;
        }
        for (const dep of deps) {
            if (dep.entity === undefined) {
                const sibling = entity.fields.find((f) => f.name === dep.field);
                if (sibling) visit(entity, sibling);
                continue;
            }
            const targetName = targetOf(dep, entity, catalog);
            const target = targetName === undefined ? undefined : entities.get(targetName);
            if (!target) continue;
            reached.add(target.name);
            const read = target.fields.find((f) => f.name === dep.field);
            if (read) visit(target, read);
        }
    };
    visit(holder, field);
    return reached;
}

/**
 * The refusals: one per (holder field, reading role, reader action) whose grant is of every field and so
 * exposes, unnamed, one that reaches an entity the role cannot read whole.
 */
export function computedFieldDisclosureViolations(contract: DisclosureShape): string[] {
    const grants = [...iterateGrants(contract.authorization ?? [])].filter(isGrantOfKind('records'));
    if (grants.length === 0) return [];
    const entities = new Map(contract.entities.map((e) => [e.name, e]));

    const readsWhole = (role: string, entity: string): boolean =>
        grants.some((g) => g.name === entity && g.action === 'read' && isUnconditioned(g)
            && (g.role === PUBLIC || (g.role === role && role !== OWNER)));

    const readersOf = (entity: string): AuthorizationGrant[] =>
        grants.filter((g) => g.name === entity && READER_ACTIONS.has(g.action));

    const errors: string[] = [];
    for (const holder of contract.entities) {
        const readers = readersOf(holder.name);
        if (readers.length === 0) continue;
        for (const field of holder.fields) {
            if (!isReadComputed(field)) continue;
            const reached = [...reachedEntities(holder, field, entities)];
            if (reached.length === 0) continue;
            for (const grant of readers) {
                // A list of fields exposes what it names and nothing else.
                if (grant.fields !== undefined) continue;
                const hidden = reached.filter((entity) => !readsWhole(grant.role, entity));
                if (hidden.length === 0) continue;
                errors.push(
                    `Entity '${holder.name}', computed field '${field.name}' (strategy: read) reads `
                    + `${hidden.map((e) => `'${e}'`).join(', ')}, which role '${grant.role}' may not read whole, `
                    + `and '${grant.role}''s '${grant.action}' grant on 'records/${holder.name}' is of every field, `
                    + `so it would expose '${field.name}' unnamed. List the grant's fields: with this one to disclose it deliberately, `
                    + 'or without it to withhold it.',
                );
            }
        }
    }
    return errors;
}

/** Throws the refusals {@link computedFieldDisclosureViolations} finds. */
export function validateComputedFieldDisclosure(contract: DisclosureShape): void {
    const errors = computedFieldDisclosureViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}
