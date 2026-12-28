// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The transitions and grants a transition's `opens` derives (`docs/policies/payments.md` §6).
 *
 * A transition that opens an operation enters a waiting state, and each result the operation reports leads out of it, or
 * out of whichever state the record is in by then, for one reported while a subscription lives. The
 * runtime applies a result as an ordinary record update by the capability's role, so the transition into the outcome
 * and the grant that lets that role take it must be in the contract the runtime reads. They are DERIVED, by these pure
 * functions, and never stored (FR-006): the loader composes them over what the tenant's rows hold
 * (`tenant-context/src/derive-declarations.ts`), the record floor unions the grant's rows beside the stored ones
 * ({@link derivedRecordPolicyRows}), and the offline validator derives them over a whole document
 * ({@link deriveOperationEdges}). An author writes neither, which {@link authoredOperationViolations} refuses by name.
 */
import { buildAuthorizationConfig, iterateGrants, type AuthorizationConfig, type AuthorizationGrant, type RoleAuthorization } from '../domain/types/authorization.js';
import { TRANSITION_ARROW } from './transition-ref-schema.js';
import { opensOf, operationDeclaration, outcomeState, type OperationDeclaration, type Opens, type PaymentOutcome } from './payment-transition-schemas.js';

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

/** A transition that opens an operation, with that operation's declaration and where each of its results leads. */
interface OpeningStep {
    readonly from: string;
    /** The waiting state it enters. */
    readonly to: string;
    readonly declaration: OperationDeclaration;
    readonly outcomes: ReadonlyArray<{ readonly result: string; readonly outcome: PaymentOutcome }>;
}

function openingStepsOf(field: FieldShape): OpeningStep[] {
    return (field.transitions ?? []).flatMap((step) => {
        const opened = opensOf(step);
        const declaration = opened === undefined ? undefined : operationDeclaration(opened.operation);
        if (opened === undefined || declaration === undefined) return [];
        const outcomes = Object.entries(opened.block.outcomes).flatMap(([result, outcome]) => (outcome === undefined ? [] : [{ result, outcome }]));
        return [{ from: step.from, to: step.to, declaration, outcomes }];
    });
}

/** The states an operation's transition leaves the record in while what it opened or acted on lives: its waiting state, and where each result that does not end it leads. */
const statesOf = (step: OpeningStep): string[] =>
    [step.to, ...step.outcomes.filter(({ result }) => !step.declaration.ends.includes(result)).map(({ outcome }) => outcomeState(outcome))];

/**
 * The states a record may be in while what `opening` opened lives, closed over every operation the record opens from one of
 * them (a change, a cancellation, a refund): each moves the record on while the provider goes on reporting.
 */
function liveStatesOf(opening: OpeningStep, steps: readonly OpeningStep[]): ReadonlySet<string> {
    const live = new Set(statesOf(opening));
    // A step that opens a life of its own (`later`) starts another set, from its own waiting state.
    const others = steps.filter((step) => step.declaration.later.length === 0);
    for (let size = 0; size !== live.size;) {
        size = live.size;
        for (const step of others) {
            if (live.has(step.from)) statesOf(step).forEach((state) => live.add(state));
        }
    }
    return live;
}

/**
 * The transitions one field's `opens` transitions derive, with the fields each writes.
 *
 * A result leads out of the waiting state. One that moved something at the provider also leads from every other state the
 * record may be in while what the provider reports on lives ({@link liveStatesOf}): a renewal finds the record `active`, and
 * a word reported between a change and its answer has moved it out of the waiting state, so the record follows the
 * provider's latest word from wherever the one before left it. A result that says nothing happened (`unchanged`) leads from
 * its waiting state alone.
 */
function derivedOf(field: FieldShape): Array<{ readonly from: string; readonly to: string; readonly sets: string[] }> {
    const steps = openingStepsOf(field);
    const lives = steps.filter((step) => step.declaration.later.length > 0).map((step) => liveStatesOf(step, steps));
    const derived = new Map<string, { from: string; to: string; sets: string[] }>();
    for (const step of steps) {
        const live = new Set(lives.filter((states) => states.has(step.to)).flatMap((states) => [...states]));
        live.delete(step.to);
        for (const { result, outcome } of step.outcomes) {
            const to = outcomeState(outcome);
            // A record already where the result leads takes no transition: it is written the fields the outcome sets.
            const elsewhere = step.declaration.unchanged.includes(result) ? [] : [...live].filter((state) => state !== to);
            for (const from of [step.to, ...elsewhere]) {
                const name = transitionName(from, to);
                const seen = derived.get(name);
                if (seen === undefined) derived.set(name, { from, to, sets: fieldsSetBy(outcome) });
                else seen.sets.push(...fieldsSetBy(outcome));
            }
        }
    }
    return [...derived.values()];
}

/** The names of the transitions of `field` that its `opens` transitions derive. */
export function derivedEdgeNames(field: FieldShape): ReadonlySet<string> {
    return new Set(derivedOf(field).map((step) => transitionName(step.from, step.to)));
}

/**
 * What an author wrote that an `opens` transition derives, which a contract refuses by name: a transition to
 * where an outcome leads, from a state it leads from, a transition entering a waiting state beside the one that opens it, and a grant of the outcome role.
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
                    refusals.push(`${entity.name}.${field.name} ${name}: this transition is derived by an \`opens\` whose outcome leads there; do not write it`);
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

/** One transition an `opens` derives: from its waiting state, or another state its result may find the record in, to where that result leads. */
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
