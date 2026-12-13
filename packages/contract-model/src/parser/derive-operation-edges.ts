// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The transitions and grants a transition's `opens` derives (`docs/policies/payments.md` §6).
 *
 * A transition that opens an operation enters a waiting state, and each result the operation reports leads out of it. The
 * runtime applies a result as an ordinary record update by the capability's role, so the transition `waiting → outcome`
 * and the grant that lets that role take it must exist in the contract the runtime reads: they are MATERIALIZED, by
 * this one function, and an author writes neither. {@link derivedEdgeNames} says which transitions are derived and
 * {@link withoutDerived} takes them out again, so the serializer exports exactly what an author wrote and a republish of
 * an export derives the same contract.
 */
import type { AuthorizationConfig, RoleAuthorization } from '../domain/types/authorization.js';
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

/** The contract with the derived transitions and the outcome role's grants materialized. A contract opening nothing is returned as it is. */
export function deriveOperationEdges<C extends ContractShape>(contract: C): C {
    const grants: Array<{ entity: string; fields: Set<string>; state: string; transitions: string[] }> = [];
    const entities = (contract.entities ?? []).map((entity) => {
        const fields = entity.fields.map((field) => {
            const derived = derivedOf(field);
            if (derived.length === 0) return field;
            const grant = { entity: entity.name, fields: new Set<string>(), state: field.name, transitions: [] as string[] };
            for (const step of derived) {
                grant.transitions.push(transitionName(step.from, step.to));
                for (const set of step.sets) grant.fields.add(set);
            }
            grants.push(grant);
            return { ...field, transitions: [...(field.transitions ?? []), ...derived.map((step) => ({ name: transitionName(step.from, step.to), from: step.from, to: step.to }))] };
        });
        return { ...entity, fields };
    });
    if (grants.length === 0) return contract;
    const role: RoleAuthorization = {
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
    return { ...contract, entities, authorization: [...(contract.authorization ?? []), role] };
}

/** One field's transitions as an author wrote them: the derived transitions taken out. */
export function withoutDerived<T extends EdgeLike>(field: { readonly name: string; readonly transitions?: ReadonlyArray<T> }): T[] {
    const derived = derivedEdgeNames(field);
    return (field.transitions ?? []).filter((step) => !derived.has(transitionName(step.from, step.to)));
}
