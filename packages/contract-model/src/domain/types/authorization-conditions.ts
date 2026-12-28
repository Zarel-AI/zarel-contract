// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { declaredIfAny, DomainError, rowValue, ownValue, ownerIdOf, isRecordOwner, type OwnerId, type OwnerIdentitySource } from '@zarel-ai/core';
/**
 * Uniform fail-closed evaluation of policy `conditions` and their shape-scoped
 * vocabulary.
 *
 * `conditions` is the optional JSON object a records grant's `when` is stored
 * as. This module is the ONLY legal consumer of `policy.conditions` for a grant
 * verdict and the write-time vocabulary check every persistence seam runs.
 *
 * Semantics: absent/empty conditions ⇒ unconstrained (the policy
 * matches as if no conditions were declared); otherwise EVERY key must be in
 * the supported vocabulary AND its predicate satisfied — any unknown or
 * unsatisfied key makes the policy a NON-MATCH for this evaluation
 * (fail-closed, per-policy: sibling policies are still evaluated).
 *
 * Condition keys are additionally SHAPE-SCOPED at write time — a key
 * declares which policy shapes may carry it, and the seam guard rejects it
 * elsewhere. Read-time
 * evaluation stays shape-blind by design: the write seams + zod belt prevent
 * wrong-shape persistence, and the census-pinned readers stay untouched.
 * The optional `registry` parameter is the test seam for exercising the
 * extension contract with synthetic keys; production callers always use the
 * default.
 */

/** Policy shapes that may carry `conditions`. */
export type PolicyConditionShape = 'section' | 'entity' | 'flow';

export interface ConditionEvaluationContext {
    readonly tenant_name: string;
    readonly user_name: string;
}

export type ConditionPredicate = (value: unknown, ctx: ConditionEvaluationContext) => boolean;

/** The condition key a records grant's `when: <field>` is stored under: `{ field: "<name>" }`. */
export const RECORD_CONDITION_KEY = 'field';

/**
 * The condition key a grant's per-transition `when` is stored under: `{ "<field>.<from>-><to>": "<boolean field>" }`. Each
 * entry qualifies taking THAT transition only; the grant itself still matches record-free, so this key is satisfied there.
 */
export const TRANSITION_CONDITIONS_KEY = 'transition_fields';

/**
 * What a records grant's `conditions` column holds, and all it holds: the field its `when` names and the field each
 * conditional transition names. Closed: the column's CHECK (`chk_rp_conditions`) admits these keys with these shapes
 * and no other, held equal to this type by a data-access fitness test.
 */
export type StoredRecordConditions = Readonly<{
    [RECORD_CONDITION_KEY]?: string;
    [TRANSITION_CONDITIONS_KEY]?: Readonly<Record<string, string>>;
}>;

/** Why `value` is not a map of transition references to the boolean field each one is judged by, or `undefined` when it is one. */
export function transitionConditionsIssue(value: unknown): string | undefined {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return 'a transition `when` must be a map of a transition to the name of ONE boolean field of the record';
    }
    for (const [ref, field] of Object.entries(value)) {
        const issue = recordConditionIssue(field);
        if (issue !== undefined) return `the \`when\` of transition '${ref}': ${issue}`;
    }
    return undefined;
}

/**
 * Closed condition-key vocabulary. Keys arrive with their consumers as registry
 * entries, never as resolver special cases.
 */
export const SUPPORTED_CONDITION_KEYS: Readonly<Record<string, ConditionPredicate>> = Object.freeze({
    // `field`: a records grant's `when: <field>`, a boolean field of the RECORD. The evaluator below has no record, so it
    // is never satisfied here: a record-conditional grant is NOT a match of a record-free verdict, which only ever narrows. The
    // write floor and the read door judge it, on the record, through `recordConditionOf`.
    [RECORD_CONDITION_KEY]: () => false,
    // A transition's `when` narrows taking that transition only (`transitionOpenOnRow`); the grant matches record-free. Malformed is a non-match.
    [TRANSITION_CONDITIONS_KEY]: (value) => transitionConditionsIssue(value) === undefined,
});

/**
 * Shape applicability of the supported keys. INTERNAL — the
 * single seam stays this module; seams pass their shape to the guard, never
 * consult key sets themselves. A key absent from this map is applicable on
 * every shape (the synthetic test-seam keys rely on that default).
 */
const CONDITION_KEY_SHAPES: Readonly<Record<string, ReadonlySet<PolicyConditionShape>>> = Object.freeze({
    [RECORD_CONDITION_KEY]: new Set<PolicyConditionShape>(['entity']),
    [TRANSITION_CONDITIONS_KEY]: new Set<PolicyConditionShape>(['entity']),
});

// Fail-LOUD coupling: every production vocabulary key
// MUST declare its shape applicability — a key added to the registry without
// a shapes entry would otherwise default to shape-unrestricted silently
// (the default exists only for synthetic test-seam keys in custom
// registries). A key arriving later hits this at module load.
for (const key of Object.keys(SUPPORTED_CONDITION_KEYS)) {
    if (!Object.prototype.hasOwnProperty.call(CONDITION_KEY_SHAPES, key)) {
        throw new Error(`authorization-conditions: supported key '${key}' has no CONDITION_KEY_SHAPES entry — declare its applicable shapes`);
    }
}

/** A records grant's `when`: the name of ONE boolean field of the record the grant is judged on. The grant holds no logic. */
export type RecordCondition = Readonly<{ field: string }>;

/** Why `value` is not the name of a field, or `undefined` when it is one. */
export function recordConditionIssue(value: unknown): string | undefined {
    if (typeof value !== 'string' || !/^[a-z][a-z0-9_]*$/.test(value)) {
        return '`when` on a records grant must name ONE boolean field of the record (`when: <field>`), not a condition: the rule is that field';
    }
    return undefined;
}

/**
 * A transition as a records grant's `transitions:` writes it: its reference, or the reference with the boolean field that
 * qualifies taking it.
 */
export type AuthoredTransition = Readonly<{ transition: string; when?: string }>;

/**
 * The qualifier a records grant carries as `when: <field>` and `transitions: [{ transition, when }]` in a contract, stored as the
 * conditions `{ field, transition_fields }`: the one place the two forms meet. `undefined` for neither.
 */
export function conditionsOfWhen(when: string | undefined, transitions?: ReadonlyArray<AuthoredTransition>): StoredRecordConditions | undefined {
    const own = when === undefined ? undefined : { [RECORD_CONDITION_KEY]: when };
    const perTransition = Object.fromEntries((transitions ?? []).flatMap((entry) => (entry.when === undefined ? [] : [[entry.transition, entry.when] as const])));
    if (Object.keys(perTransition).length === 0) return own;
    return { ...own, [TRANSITION_CONDITIONS_KEY]: perTransition };
}

/** The inverse of {@link conditionsOfWhen} for the grant's own `when`: the `when: <field>` a stored `{ field }` condition is written as in a contract. */
export function whenOfConditions(conditions: StoredRecordConditions | undefined): string | undefined {
    return conditions === undefined ? undefined : ownValue(conditions, RECORD_CONDITION_KEY) as string | undefined;
}

/** The per-transition `when` of stored conditions: transition reference → field name. Empty when none. A malformed value is never read here: the key's predicate makes such a grant a non-match. */
export function transitionConditionsOf(conditions: unknown): Readonly<Record<string, string>> {
    const normalized = normalizeConditions(conditions);
    if (normalized === null || normalized === undefined || !Object.prototype.hasOwnProperty.call(normalized, TRANSITION_CONDITIONS_KEY)) return {};
    const value = ownValue(normalized, TRANSITION_CONDITIONS_KEY);
    return transitionConditionsIssue(value) === undefined ? (value as Readonly<Record<string, string>>) : {};
}

/** The `transitions:` a stored grant is written as in a contract: each reference, carrying its `when` where it has one. */
export function authoredTransitionsOf(refs: ReadonlyArray<string>, conditions: Readonly<Record<string, unknown>> | undefined): AuthoredTransition[] {
    const perTransition = transitionConditionsOf(conditions);
    return refs.map((ref) => (Object.prototype.hasOwnProperty.call(perTransition, ref) ? { transition: ref, when: ownValue(perTransition, ref) as string } : { transition: ref }));
}

/**
 * The `when: <field>` a policy's conditions carry, `null` when it carries none, and `undefined` when the value there is
 * not a field name — which a judge treats as a non-match, never as no predicate.
 */
export function recordConditionOf(conditions: unknown): RecordCondition | null | undefined {
    const normalized = normalizeConditions(conditions);
    if (normalized === null) return null;
    if (normalized === undefined) return undefined;
    if (!Object.prototype.hasOwnProperty.call(normalized, RECORD_CONDITION_KEY)) return null;
    const value = ownValue(normalized, RECORD_CONDITION_KEY);
    return recordConditionIssue(value) === undefined ? { field: value as string } : undefined;
}

/**
 * The `when: <field>` of a policy that is a grant OVER RECORDS for this actor: its conditions carry a well-formed `field` and every
 * OTHER key is satisfied by `ctx`. `null` for a policy with none, one whose `field` is malformed (a non-match, never "no
 * predicate") or whose other keys fail. The record-free verdict never matches such a policy ({@link SUPPORTED_CONDITION_KEYS});
 * this is how the one verdict hands it on to be judged against a record.
 */
export function recordGrantOf(conditions: unknown, ctx: ConditionEvaluationContext): RecordCondition | null {
    const record = recordConditionOf(conditions);
    if (record === null || record === undefined) return null;
    const rest = Object.fromEntries(Object.entries(normalizeConditions(conditions) ?? {}).filter(([key]) => key !== RECORD_CONDITION_KEY));
    return evaluatePolicyConditions(rest, ctx) ? record : null;
}

/**
 * A `when: <field>` compiled for one actor: the ONE form the floor judges in memory ({@link recordSatisfies}, over
 * the record's data as the decision reader completed it) and the repositories turn into SQL, so a list is filtered by exactly
 * what a read refuses by. `actor` is the identity a computed field reads as `actor`. `nobody` is explicit: an actor whose identity
 * does not derive satisfies nothing, and must never read as "no predicate" (which is every record).
 */
export type RecordPredicate =
    | { readonly kind: 'field_true'; readonly field: string; readonly actor: string; readonly ownedBy?: string }
    | { readonly kind: 'nobody' };

/**
 * A {@link RecordPredicate} as the repositories apply it: lowered to SQL by the authority that evaluates a computed field for
 * every row (record-service holds the catalog it needs). `at` renders it for the alias the records row is read under, so a list, a
 * by-id read and a join each correlate with their own row; the SQL text is structural and every value a binding. `nobody` stays
 * explicit: no row, never "no predicate".
 */
export type LoweredRecordPredicate =
    | { readonly kind: 'sql'; readonly at: (alias: string) => { readonly sql: string; readonly bindings: readonly (string | number | boolean)[] } }
    | { readonly kind: 'nobody' };

/**
 * Compile a well-formed {@link RecordCondition} for `actor`. `ownedOnly` is the `owner` pseudo-role's grant: its `when` qualifies
 * the rows the actor owns, so the predicate holds for an owned row whose field is true, and for no other.
 */
export function compileRecordCondition(condition: RecordCondition, actor: OwnerIdentitySource, ownedOnly = false): RecordPredicate {
    const identity = ownerIdOf(actor);
    if (identity === null) return { kind: 'nobody' };
    return { kind: 'field_true', field: condition.field, actor: identity, ...(ownedOnly ? { ownedBy: identity } : {}) };
}

/**
 * Whether a record's `data` satisfies the predicate: the named field holds `true`. `data` is the record as the DECISION reader
 * completed it for this actor, so a computed field is there; a field the record does not hold, a `null`, or anything but `true`
 * is no match (fail closed) — the SQL form compares the same value.
 */
export function recordSatisfies(predicate: RecordPredicate, data: Readonly<Record<string, unknown>>, ownerName?: string | null): boolean {
    if (predicate.kind === 'nobody') return false;
    // An `owner` grant's predicate also needs the row to be the actor's own; a seam that states no owner owns nothing.
    if (predicate.ownedBy !== undefined && !isRecordOwner({ owner_name: ownerName }, predicate.ownedBy as OwnerId)) return false;
    return Object.prototype.hasOwnProperty.call(data, predicate.field) && ownValue(data, predicate.field) === true;
}

/**
 * Normalize a persisted conditions value (JSONB may surface as an object or a
 * JSON string depending on the read path). Returns `null` for "no conditions"
 * (absent), the object for a plain-object value, and `undefined` for any
 * malformed value — which the evaluator treats as NON-MATCH (fail-closed):
 * junk written outside the validated seams must never read as "unconstrained".
 */
function normalizeConditions(
    conditions: unknown,
): Readonly<Record<string, unknown>> | null | undefined {
    if (conditions === null || conditions === undefined) {
        return null;
    }
    let value: unknown = conditions;
    if (typeof value === 'string') {
        try {
            value = JSON.parse(value);
        } catch {
            return undefined;
        }
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return undefined;
    }
    return value as Readonly<Record<string, unknown>>;
}

export function evaluatePolicyConditions(
    conditions: unknown,
    ctx: ConditionEvaluationContext,
    registry: Readonly<Record<string, ConditionPredicate>> = SUPPORTED_CONDITION_KEYS,
): boolean {
    const normalized = normalizeConditions(conditions);
    if (normalized === null) {
        return true;
    }
    if (normalized === undefined) {
        return false;
    }
    return Object.keys(normalized).every((key) => {
        const predicate = ownValue(registry, key);
        return predicate !== undefined && predicate(ownValue(normalized, key), ctx);
    });
}

/**
 * Union the `fields` allowlists of a set of ALREADY-MATCHED policy rows.
 *
 * THE ONE RULE, and it has three distinct cases that were repeatedly collapsed:
 *   - a row whose `fields` is `null` is UNRESTRICTED, and unrestricted DOMINATES the union —
 *     one grant that opens everything cannot be narrowed by a sibling that does not. Returns
 *     `null`.
 *   - an EMPTY row set contributes `[]`, not `null`. "Nobody granted this" must contribute
 *     nothing, never everything.
 *   - a row whose `fields` key is ABSENT is a query that did not select the column, which the
 *     column itself can never produce (a NULL arrives as `null`). Reading that as
 *     "unrestricted" is exactly how an `update` grant's allowlist came to attenuate nothing at
 *     all, so it throws.
 *
 * Callers pass only rows they have already matched — a condition-failing policy is a
 * per-policy non-match, and it must contribute no fields for the same reason it
 * grants no scope.
 *
 * NOT the same function as `unionPolicyFields` in `record-authorization`'s
 * `write-authorization-helpers.ts`, which is the CREATE side and returns `null` for an empty
 * set — a footgun its own caller works around at the call site. That one is left alone
 * deliberately: changing what an empty create-policy set means is a change to create
 * authorization, not to this.
 */
export function unionPolicyFieldAllowlists(
    rows: ReadonlyArray<{ readonly fields?: readonly string[] | null }>,
    where: string,
): readonly string[] | null {
    const allowed: string[] = [];
    for (const row of rows) {
        const fields = row.fields;
        if (fields === undefined) {
            throw new Error(
                `${where}: a policy row arrived without its \`fields\` column — the query that read `
                + 'it must select `fields`; absent is not "unrestricted"',
            );
        }
        if (fields === null) return null;
        allowed.push(...fields);
    }
    return allowed;
}

/**
 * Write-seam rejection: thrown by every persistence seam when a policy
 * write carries conditions outside the supported vocabulary (or
 * outside the keys' applicable shapes). Mapped to a 422
 * (`unsupported_condition_keys`) at the API error layers.
 */
export class UnsupportedConditionKeysError extends DomainError {
    constructor(readonly keys: ReadonlyArray<string>, where?: string) {
        super('unsupported_condition_keys', 'policy conditions carry keys outside the closed supported vocabulary', {
            keys: keys.map(rowValue),
            where: declaredIfAny(where),
        });
        this.name = 'UnsupportedConditionKeysError';
    }
}

/**
 * Keys of `conditions` outside the supported vocabulary, sorted. With a
 * `shape`, keys whose declared applicability excludes that shape are also
 * unsupported — undeclared keys stay shape-unrestricted.
 */
export function unsupportedConditionKeys(
    conditions: Readonly<Record<string, unknown>> | null | undefined,
    shape?: PolicyConditionShape,
    registry: Readonly<Record<string, ConditionPredicate>> = SUPPORTED_CONDITION_KEYS,
): string[] {
    if (conditions === null || conditions === undefined) {
        return [];
    }
    return Object.keys(conditions)
        .filter((key) => {
            if (ownValue(registry, key) === undefined) {
                return true;
            }
            if (shape === undefined) {
                return false;
            }
            const shapes = Object.prototype.hasOwnProperty.call(CONDITION_KEY_SHAPES, key)
                ? ownValue(CONDITION_KEY_SHAPES, key)
                : undefined;
            return shapes !== undefined && !shapes.has(shape);
        })
        .sort();
}

/**
 * Seam guard: throw `UnsupportedConditionKeysError` when `conditions`
 * carries keys outside the supported vocabulary — or, when the seam names its
 * policy `shape`, outside the keys' applicable shapes. The ONE assert every
 * write seam calls — seam behavior changes happen here, never per-seam.
 */
export function assertSupportedConditionKeys(
    conditions: Readonly<Record<string, unknown>> | null | undefined,
    where: string,
    shape?: PolicyConditionShape,
): void {
    const offending = unsupportedConditionKeys(conditions, shape);
    if (offending.length > 0) {
        throw new UnsupportedConditionKeysError(offending, where);
    }
}

/** The condition keys no `when` is written with: they are the stored form of another qualifier (a grant's `transitions: [{ transition, when }]`). */
export const STORED_ONLY_CONDITION_KEYS: ReadonlySet<string> = new Set([TRANSITION_CONDITIONS_KEY]);
