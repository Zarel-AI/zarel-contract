// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The transitions and grants a transition's `opens` derives (`docs/policies/payments.md` §6).
 *
 * A transition that opens an operation enters a waiting state, and each result the operation reports leads out of it. The
 * runtime applies a result as an ordinary record update by the capability's role, so the transition `waiting → outcome`
 * and the grant that lets that role take it must be in the contract the runtime reads. They are DERIVED, by these pure
 * functions, and never stored (FR-006): the loader composes them over what the tenant's rows hold
 * (`tenant-context/src/derive-declarations.ts`), the record floor unions the grant's rows beside the stored ones
 * ({@link derivedRecordPolicyRows}), and the offline validator derives them over a whole document
 * ({@link deriveOperationEdges}). An author writes neither, which {@link authoredOperationViolations} refuses by name.
 */
import { buildAuthorizationConfig, iterateGrants, type AuthorizationConfig, type AuthorizationGrant, type RoleAuthorization } from '../domain/types/authorization.js';
import { TRANSITION_ARROW } from './transition-ref-schema.js';
import { opensOf, outcomeState, type Opens, type PaymentOutcome } from './payment-transition-schemas.js';

/** The role that alone moves a record to where an operation's result leads. */
export const OPERATION_OUTCOME_ROLE = 'payments';

interface EdgeLike {
    readonly name?: string;
    readonly from: string;
    readonly to: string;
    readonly opens?: Opens | undefined;
}
interface FieldShape { readonly name: string; readonly transitions?: ReadonlyArray<EdgeLike> }
interface EntityShape { readonly name: string; readonly fields: ReadonlyArray<FieldShape> }
interface ContractShape { readonly entities?: ReadonlyArray<EntityShape>; readonly authorization?: AuthorizationConfig | undefined }

const transitionName = (from: string, to: string): string => `${from}${TRANSITION_ARROW}${to}`;

/** The fields an outcome writes beside the state: its `set` entries. */
const fieldsSetBy = (outcome: PaymentOutcome): string[] => (outcome.set ?? []).map((entry) => entry.field);

/** The transitions one field's `opens` transitions derive, with the fields each writes. */
function derivedOf(field: FieldShape): Array<{ readonly from: string; readonly to: string; readonly sets: string[] }> {
    const derived = new Map<string, { from: string; to: string; sets: string[] }>();
    for (const step of field.transitions ?? []) {
        const opened = opensOf(step);
        if (opened === undefined) continue;
        for (const outcome of Object.values(opened.block.outcomes)) {
            if (outcome === undefined) continue;
            const to = outcomeState(outcome);
            const name = transitionName(step.to, to);
            const seen = derived.get(name);
            if (seen === undefined) derived.set(name, { from: step.to, to, sets: fieldsSetBy(outcome) });
            else seen.sets.push(...fieldsSetBy(outcome));
        }
    }
    return [...derived.values()];
}

/** The names of the transitions of `field` that its `opens` transitions derive. */
export function derivedEdgeNames(field: FieldShape): ReadonlySet<string> {
    return new Set(derivedOf(field).map((step) => transitionName(step.from, step.to)));
}

/**
 * What an author wrote that an `opens` transition derives, which a contract refuses by name: a transition leaving a waiting state to
 * where an outcome leads, a transition entering a waiting state beside the one that opens it, and a grant of the outcome role.
 * Judged over the AUTHORED contract: once derived, the two are one.
 */
export function authoredOperationViolations(contract: ContractShape): string[] {
    const refusals: string[] = [];
    for (const entity of contract.entities ?? []) {
        for (const field of entity.fields) {
            const derived = derivedEdgeNames(field);
            const waiting = new Set((field.transitions ?? []).filter((step) => step.opens !== undefined).map((step) => step.to));
            for (const step of field.transitions ?? []) {
                const name = transitionName(step.from, step.to);
                if (derived.has(name)) {
                    refusals.push(`${entity.name}.${field.name} ${name}: this transition is derived by the \`opens\` that enters \`${step.from}\`; do not write it`);
                } else if (step.opens === undefined && waiting.has(step.to)) {
                    refusals.push(`${entity.name}.${field.name} ${name}: \`${step.to}\` is the waiting state of an \`opens\` transition, which alone enters it`);
                }
            }
        }
    }
    if ((contract.authorization ?? []).some((role) => role.role === OPERATION_OUTCOME_ROLE)) {
        refusals.push(`authorization: the \`${OPERATION_OUTCOME_ROLE}\` role's grants are derived from the transitions that \`opens\` an operation; do not write them`);
    }
    return refusals;
}

/** One transition an `opens` derives: from its waiting state to where one of its outcomes leads. */
export interface DerivedEdge {
    readonly entity: string;
    readonly field: string;
    readonly from: string;
    readonly to: string;
}

/** Every transition the `opens` of `contract`'s transitions derive, in entity, field and outcome order. */
export function derivedEdgesOf(contract: ContractShape): DerivedEdge[] {
    return (contract.entities ?? []).flatMap((entity) => entity.fields.flatMap((field) => derivedOf(field)
        .map((step) => ({ entity: entity.name, field: field.name, from: step.from, to: step.to }))));
}

/** The outcome role's grants the `opens` of `contract`'s transitions derive, role-centric, or `undefined` where nothing is opened. */
function outcomeRoleOf(contract: ContractShape): RoleAuthorization | undefined {
    const grants: Array<{ entity: string; fields: Set<string>; state: string; transitions: string[] }> = [];
    for (const entity of contract.entities ?? []) {
        for (const field of entity.fields) {
            const derived = derivedOf(field);
            if (derived.length === 0) continue;
            const grant = { entity: entity.name, fields: new Set<string>(), state: field.name, transitions: [] as string[] };
            for (const step of derived) {
                grant.transitions.push(transitionName(step.from, step.to));
                for (const set of step.sets) grant.fields.add(set);
            }
            grants.push(grant);
        }
    }
    if (grants.length === 0) return undefined;
    return {
        role: OPERATION_OUTCOME_ROLE,
        grants: [...new Set(grants.map((g) => g.entity))].map((entity) => {
            const mine = grants.filter((g) => g.entity === entity);
            // A state field names the derived transitions it opens, inside its entry; a field an outcome sets is kept whole.
            const byState = new Map<string, string[]>();
            for (const g of mine) byState.set(g.state, [...(byState.get(g.state) ?? []), ...g.transitions]);
            const sets = [...new Set(mine.flatMap((g) => [...g.fields]))].filter((name) => !byState.has(name));
            return {
                on: `records/${entity}`,
                actions: [{ update: { fields: { kind: 'only' as const, only: [
                    ...[...byState].map(([field, transitions]) => ({ field, transitions: { kind: 'only' as const, only: transitions.map((transition) => ({ transition })) } })),
                    ...sets.map((field) => ({ field })),
                ] } } }],
            };
        }),
    } as RoleAuthorization;
}

/** The outcome role's grants the `opens` of `contract`'s transitions derive, flattened as every grant is (`iterateGrants`). */
export function derivedOutcomeGrants(contract: ContractShape): AuthorizationGrant[] {
    const role = outcomeRoleOf(contract);
    return role === undefined ? [] : [...iterateGrants([role])];
}

/**
 * The role-centric block of a composed contract without the roles its `opens` derive: what its authors wrote. The outcome
 * role is one no document may grant to (`authoredOperationViolations`), so its whole entry is derived, and the entries are
 * told apart by role. Asked of the contract a loader composed (the derived transitions open nothing, so they derive nothing).
 */
export function authoredAuthorizationOf(contract: ContractShape): AuthorizationConfig {
    const derived = new Set(buildAuthorizationConfig(derivedOutcomeGrants(contract)).map((entry) => entry.role));
    return (contract.authorization ?? []).filter((entry) => !derived.has(entry.role));
}

/** A record policy row as the floor reads one (`authorization/records/policies`). */
export interface DerivedRecordPolicyRow {
    readonly entity_name: string;
    readonly role: string;
    readonly action: string;
    readonly fields: string[] | null;
    readonly conditions: Record<string, unknown> | null;
    readonly transitions: string[] | null;
    readonly checks: string[] | null;
}

/**
 * The derived outcome grants as the record policy rows the floor decides by: the rows a publish would have written for
 * them, which no publish writes. The floor unions them beside the stored rows and the built-in ones, so the derived grant
 * reaches a decision through the same union and never a second path.
 */
export function derivedRecordPolicyRows(contract: ContractShape): DerivedRecordPolicyRow[] {
    return derivedOutcomeGrants(contract).flatMap((grant) => (grant.kind !== 'records' ? [] : [{
        entity_name: grant.name,
        role: grant.role,
        action: String(grant.action),
        fields: grant.fields ? [...grant.fields] : null,
        conditions: grant.when ? { ...grant.when } : null,
        transitions: grant.transitions ? [...grant.transitions] : null,
        checks: grant.checks ? [...grant.checks] : null,
    }]));
}

/**
 * The contract with the derived transitions and the outcome role's grants composed in: what the offline validator judges a
 * whole document over, as the loader composes a stored one. A contract opening nothing is returned as it is.
 */
export function deriveOperationEdges<C extends ContractShape>(contract: C): C {
    const role = outcomeRoleOf(contract);
    if (role === undefined) return contract;
    const outcomeSteps = derivedEdgesOf(contract);
    const entities = (contract.entities ?? []).map((entity) => ({
        ...entity,
        fields: entity.fields.map((field) => {
            const mine = outcomeSteps.filter((step) => step.entity === entity.name && step.field === field.name);
            return mine.length === 0 ? field : { ...field, transitions: [...(field.transitions ?? []), ...mine.map((step) => ({ name: transitionName(step.from, step.to), from: step.from, to: step.to }))] };
        }),
    }));
    return { ...contract, entities, authorization: [...(contract.authorization ?? []), role] };
}
