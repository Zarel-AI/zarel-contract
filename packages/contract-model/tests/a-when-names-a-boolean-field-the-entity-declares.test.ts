// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/** A records grant's `when: <field>` publishes only over a boolean field the entity declares, stored or computed. */
import { ValidationError } from '@zarel-ai/core';
import { recordConditionViolations, validateRecordConditions, type RecordConditionShape } from '../src/parser/contract-validator-record-condition';

const fields = [
    { name: 'is_mine', type: 'boolean' },
    { name: 'is_my_delivery', type: 'boolean', compute: { expression: 'driver == actor', strategy: 'read' } },
    { name: 'driver', type: 'reference', references: 'users' },
    { name: 'notes', type: 'string' },
    { name: 'secret', type: 'boolean', personal: true },
];
const grantOn = (when: string): RecordConditionShape => ({
    entities: [{ name: 'orders', fields }],
    authorization: [{ role: 'driver', grants: [{ on: 'records/orders', actions: [{ read: { when, fields: { kind: 'all' } } }] }] }] as never,
});

describe('a when names a boolean field the entity declares', () => {
    it.each(['is_mine', 'is_my_delivery'])('admits %s, stored or computed', (field) => {
        expect(recordConditionViolations(grantOn(field))).toEqual([]);
    });

    it.each([
        ['missing', 'is not a field of the entity'],
        ['notes', 'not a boolean'],
        ['driver', 'not a boolean'],
        ['secret', 'is `personal`'],
    ])('refuses %s', (field, why) => {
        const refusals = recordConditionViolations(grantOn(field));
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toContain(why);
        expect(() => validateRecordConditions(grantOn(field))).toThrow(ValidationError);
    });
});

describe('a transition when names a boolean field the entity declares', () => {
    const states = { name: 'status', type: 'string', transitions: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }] };
    const onTransition = (field: string, transition = 'b->c'): RecordConditionShape => ({
        entities: [{ name: 'orders', fields: [...fields, states] }],
        authorization: [{ role: 'analyst', grants: [{ on: 'records/orders', actions: [{ update: { fields: { kind: 'only', only: [{ field: 'status', transitions: { kind: 'only', only: [{ transition, when: field }] } }] } } }] }] }] as never,
    });
    // The authored form reaches the validator as stored: the grant's `when` carries `transition_fields`.
    const asStored = (shape: RecordConditionShape): RecordConditionShape => shape;

    it('admits a stored or computed boolean field of a transition the grant opens', () => {
        for (const field of ['is_mine', 'is_my_delivery']) expect(recordConditionViolations(asStored(onTransition(field)))).toEqual([]);
    });

    it.each([['missing', 'is not a field of the entity'], ['notes', 'not a boolean'], ['secret', 'is `personal`']])('refuses %s', (field, why) => {
        const refusals = recordConditionViolations(asStored(onTransition(field)));
        expect(refusals).toHaveLength(1);
        expect(refusals[0]).toContain(why);
    });

    it('refuses a transition the entity does not declare', () => {
        expect(recordConditionViolations(asStored(onTransition('is_mine', 'c->a')))[0]).toContain('declares no such transition');
    });
});
