// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A records grant's `when: <field>` names ONE boolean field of the record. The vocabulary admits its stored form
 * (`{ field }`) on the entity shape only; a record-free evaluator never satisfies it (a verdict without the record only narrows);
 * anything but a field name is refused at publish, and so is the old `when: { record: … }`.
 */
import { buildAuthorizationConfig, iterateGrants, type AuthorizationConfig } from '../src/domain/types/authorization';
import {
    authoredTransitionsOf,
    compileRecordCondition,
    conditionsOfWhen,
    evaluatePolicyConditions,
    recordConditionIssue,
    recordConditionOf,
    recordSatisfies,
    transitionConditionsIssue,
    transitionConditionsOf,
    unsupportedConditionKeys,
    whenOfConditions,
} from '../src/domain/types/authorization-conditions';
import { AuthorizationSchema } from '../src/parser/authorization-schemas';

const ctx = { tenant_name: 't', user_name: 'maria' };

describe('a when naming a field', () => {
    it('is in the vocabulary of the entity shape and of no other', () => {
        expect(unsupportedConditionKeys({ field: 'is_mine' }, 'entity')).toEqual([]);
        for (const shape of ['section', 'flow'] as const) {
            expect(unsupportedConditionKeys({ field: 'is_mine' }, shape)).toEqual(['field']);
        }
    });

    it('is no key of the old `record` form, which is deleted', () => {
        expect(unsupportedConditionKeys({ record: { driver: 'actor' } }, 'entity')).toEqual(['record']);
    });

    it('is never satisfied by an evaluator that holds no record', () => {
        expect(evaluatePolicyConditions({ field: 'is_mine' }, ctx)).toBe(false);
    });

    it('is written `when: <field>` and stored `{ field }`, and the two read back as each other', () => {
        expect(conditionsOfWhen('is_mine')).toEqual({ field: 'is_mine' });
        expect(whenOfConditions({ field: 'is_mine' })).toBe('is_mine');
        // The stored shape is closed (`StoredRecordConditions`, `chk_rp_conditions`): a grant's own `when` is its `field` and
        // nothing else is read back as one, so a statement never carries what the parser would refuse.
        expect(whenOfConditions({ transition_fields: { 'status.open->closed': 'is_mine' } })).toBeUndefined();
        expect(whenOfConditions({ field: 'is_mine', transition_fields: { 'status.open->closed': 'can_close' } })).toBe('is_mine');
        expect(whenOfConditions({})).toBeUndefined();
        expect(whenOfConditions(undefined)).toBeUndefined();
        expect(conditionsOfWhen('is_mine', [{ transition: 'status.open->closed', when: 'can_close' }, { transition: 'status.closed->open' }]))
            .toEqual({ field: 'is_mine', transition_fields: { 'status.open->closed': 'can_close' } });
        expect(conditionsOfWhen(undefined)).toBeUndefined();
    });

    // The statement a stored grant is written as holds `when` and never a `conditions` block: the parser refuses that
    // key, so a read that emitted it answered a statement its own write-back was refused for.
    it('is the only form a stored condition is written back in: a statement holds no `conditions`', () => {
        const authored: AuthorizationConfig = [{
            role: 'clerk',
            grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' }, when: 'is_mine' } }, { list: { fields: { kind: 'all' } } }] }],
        }];
        const stored = [...iterateGrants(authored)];
        expect(stored.map((grant) => grant.when)).toEqual([{ field: 'is_mine' }, undefined]);
        const written = buildAuthorizationConfig(stored);
        expect(written).toEqual(authored);
        expect(JSON.stringify(written)).not.toContain('conditions');
    });

    it('is read back whole, and a malformed value is not "no predicate"', () => {
        expect(recordConditionOf({ field: 'is_mine' })).toEqual({ field: 'is_mine' });
        expect(recordConditionOf(JSON.stringify({ field: 'is_mine' }))).toEqual({ field: 'is_mine' });
        expect(recordConditionOf(null)).toBeNull();
        expect(recordConditionOf({})).toBeNull();
        for (const bad of [{ field: '' }, { field: 'Is_Mine' }, { field: { a: 1 } }, { field: ['x'] }, { field: 3 }]) {
            expect(recordConditionOf(bad)).toBeUndefined();
        }
    });

    it('is refused at publish when it is anything but a field name', () => {
        expect(recordConditionIssue('is_mine')).toBeUndefined();
        for (const bad of [{}, 'A b', 5, '', null, ['is_mine']]) {
            expect(recordConditionIssue(bad)).toBe('`when` on a records grant must name ONE boolean field of the record (`when: <field>`), not a condition: the rule is that field');
        }
    });
});

describe('a grant statement `when`', () => {
    const parse = (on: string, when: unknown): ReturnType<typeof AuthorizationSchema.safeParse> =>
        AuthorizationSchema.safeParse([{ role: 'driver', grants: [{ on, actions: [{ read: { fields: { kind: 'all' }, when } }] }] }]);

    it('is a field name on a records grant', () => {
        expect(parse('records/orders', 'is_mine').success).toBe(true);
    });

    it('refuses the old `when: { record: … }`, a condition object and a non-name on a records grant', () => {
        expect(parse('records/orders', { record: { driver: 'actor' } }).success).toBe(false);
        expect(parse('records/orders', { field: 'is_mine' }).success).toBe(false);
        expect(parse('records/orders', 'Not A Name').success).toBe(false);
    });
});

describe('a when compiled for an actor', () => {
    const maria = { user_name: 'maria@example.com' };

    it('holds for a record whose named field is true, and for no other', () => {
        const predicate = compileRecordCondition({ field: 'is_mine' }, maria);
        expect(predicate).toEqual({ kind: 'field_true', field: 'is_mine', actor: 'maria@example.com' });
        expect(recordSatisfies(predicate, { is_mine: true })).toBe(true);
        expect(recordSatisfies(predicate, { is_mine: false })).toBe(false);
        expect(recordSatisfies(predicate, { is_mine: null })).toBe(false);
        expect(recordSatisfies(predicate, { is_mine: 'true' })).toBe(false);
        expect(recordSatisfies(predicate, {})).toBe(false);
    });

    it('is `nobody` for an actor that identifies nobody — never "no predicate"', () => {
        const predicate = compileRecordCondition({ field: 'is_mine' }, { user_name: 'anonymous' });
        expect(predicate).toEqual({ kind: 'nobody' });
        expect(recordSatisfies(predicate, { is_mine: true })).toBe(false);
    });

    it('does not read a prototype member as a held field', () => {
        expect(recordSatisfies(compileRecordCondition({ field: 'constructor' }, maria), {})).toBe(false);
    });
});

describe('a transition when', () => {
    const authored = [{ transition: 'status.b->c', when: 'within_policy' }, { transition: 'status.a->b' }] as const;
    // Authored, a transition lives inside the field it moves with no `<field>.` prefix; stored, it is qualified.
    const inField = (entries: ReadonlyArray<Record<string, unknown>>): unknown[] => entries.map((entry) => ({ ...entry, transition: String(entry.transition).replace('status.', '') }));
    const parse = (action: string, entries: ReadonlyArray<Record<string, unknown>>): { success: boolean } => {
        const field = { field: 'status', transitions: { kind: 'only', only: inField(entries) } };
        const statement = action === 'update'
            ? { update: { fields: { kind: 'only', only: [field] } } }
            : { [action]: { transitions: { kind: 'only', only: [field] }, checks: { kind: 'all' } } };
        return AuthorizationSchema.safeParse([{ role: 'analyst', grants: [{ on: 'records/requests', actions: [statement] }] }]);
    };

    it('is stored beside the grant\'s own `when`, and written back as the transition carrying it', () => {
        expect(conditionsOfWhen('is_mine', authored)).toEqual({ field: 'is_mine', transition_fields: { 'status.b->c': 'within_policy' } });
        expect(conditionsOfWhen(undefined, [{ transition: 'status.a->b' }])).toBeUndefined();
        expect(whenOfConditions({ field: 'is_mine', transition_fields: { 'status.b->c': 'x' } })).toBe('is_mine');
        expect(whenOfConditions({ transition_fields: { 'status.b->c': 'x' } })).toBeUndefined();
        expect(authoredTransitionsOf(['status.a->b', 'status.b->c'], { transition_fields: { 'status.b->c': 'within_policy' } })).toEqual([{ transition: 'status.a->b' }, authored[0]]);
    });

    it('is never satisfied wrongly: malformed is a non-match, a well-formed one leaves the grant matching', () => {
        expect(evaluatePolicyConditions({ transition_fields: { 'status.b->c': 'within_policy' } }, ctx)).toBe(true);
        expect(evaluatePolicyConditions({ transition_fields: { 'status.b->c': 'Bad Name' } }, ctx)).toBe(false);
        expect(evaluatePolicyConditions({ transition_fields: ['x'] }, ctx)).toBe(false);
        expect(transitionConditionsIssue({ 'status.b->c': 'within_policy' })).toBeUndefined();
        expect(transitionConditionsIssue({ 'status.b->c': 5 })).toMatch(/^the `when` of transition 'status\.b->c': `when` on a records grant must name ONE boolean field/);
        expect(transitionConditionsIssue(['x'])).toBe('a transition `when` must be a map of a transition to the name of ONE boolean field of the record');
        // A malformed stored value is read as no transition's `when`, and the grant it sits on is a non-match (above).
        expect(transitionConditionsOf({ transition_fields: { 'status.b->c': 5 } })).toEqual({});
        expect(transitionConditionsOf({ transition_fields: { 'status.b->c': 'within_policy' } })).toEqual({ 'status.b->c': 'within_policy' });
    });

    it('is accepted inside the field of an `update` grant, and of an `approve` that decides the transition, and refused with no field name', () => {
        expect(parse('update', authored).success).toBe(true);
        // An `approve` decides its transitions grouped by field, each entry the same block `{ transition, when? }` an `update` writes.
        expect(parse('approve', authored).success).toBe(true);
        for (const action of ['update', 'approve']) {
            expect(parse(action, [{ transition: 'status.a->b', when: 'Not A Name' }]).success).toBe(false);
            expect(parse(action, [{ transition: 'status.a->b', when: { record: 1 } }]).success).toBe(false);
        }
    });

    it('is refused inside a field of any other action, which opens no transition', () => {
        const field = { field: 'status', transitions: { kind: 'only', only: [{ transition: 'a->b', when: 'within_policy' }] } };
        for (const action of ['create', 'read', 'delete', 'list']) {
            expect(AuthorizationSchema.safeParse([{ role: 'analyst', grants: [{ on: 'records/requests', actions: [{ [action]: { fields: { kind: 'only', only: [field] } } }] }] }]).success).toBe(false);
        }
    });
});
