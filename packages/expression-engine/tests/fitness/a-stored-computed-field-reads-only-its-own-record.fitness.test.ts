// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The ruling of 2026-11-02: a stored computed copy reads only its own record, so it can never go
 * stale, and every other computed value is computed from its source, all the way down. That recursion
 * ends because publish refuses a cycle, so a cycle through a reference field is refused here too.
 */

import { judgeContractExpressions, type ValidatableEntity } from '../../src/index';

const compute = (expression: string, strategy: 'write' | 'read'): { expression: string; strategy: 'write' | 'read' } => ({ expression, strategy });

const customers = (rating: { expression: string; strategy: 'write' | 'read' }): ValidatableEntity => ({
    name: 'customers',
    fields: [
        { name: 'base', type: 'number' },
        { name: 'account', type: 'reference', references: 'accounts' },
        { name: 'rating', type: 'number', compute: rating },
    ],
});
const accounts = (fields: ValidatableEntity['fields']): ValidatableEntity => ({
    name: 'accounts',
    fields: [
        { name: 'limit', type: 'number' },
        { name: 'place', type: 'address' },
        { name: 'customer', type: 'reference', references: 'customers' },
        { name: 'items', type: 'reference[]', references: 'payments' },
        ...fields,
    ],
});
const payments: ValidatableEntity = {
    name: 'payments',
    fields: [{ name: 'amount', type: 'number' }, { name: 'account', type: 'reference', references: 'accounts' }],
};

const errorsOf = (...entities: ValidatableEntity[]): readonly string[] =>
    judgeContractExpressions({ entities: [] }, entities, {}).errors;
const withField = (expression: string, strategy: 'write' | 'read' = 'write', extra: ValidatableEntity['fields'] = []): readonly string[] =>
    errorsOf(customers(compute('base * 2', 'read')), payments, accounts([{ name: 'kept', type: 'number', compute: compute(expression, strategy) }, ...extra]));

describe('a stored computed field reads only its own record', () => {
    it.each([
        ['a navigation', 'customer.base', 'customer.base'],
        ['a forward aggregation', 'items.sum(amount)', 'items'],
        ['a reverse aggregation', 'payments@account.sum(amount)', 'payments@account'],
        ['a navigation inside a conditional', 'limit > 1 ? customer.base : 0', 'customer.base'],
        ['a navigation inside a call', 'abs(customer.base)', 'customer.base'],
    ])('refuses %s, naming the field and what it reads', (_label, expression, crossing) => {
        expect(withField(expression)).toContainEqual(expect.stringContaining(
            `Entity 'accounts', computed field 'kept' is stored (strategy: write) and reads another record ('${crossing}')`,
        ));
    });

    it('refuses one reaching another record through a read-strategy field of its own record, transitively', () => {
        expect(withField('via + 1', 'write', [
            { name: 'via', type: 'number', compute: compute('deeper', 'read') },
            { name: 'deeper', type: 'number', compute: compute('customer.base', 'read') },
        ])).toContainEqual(expect.stringContaining(
            'reads another record (\'customer.base\'), through its own read-strategy field \'deeper\'',
        ));
    });

    it('says to declare it read', () => {
        expect(withField('customer.base')).toContainEqual(expect.stringContaining('Compute \'kept\' when a record is read (strategy: read)'));
    });

    it.each([
        ['its own field', 'limit * 2', []],
        ['a member of its own value', 'place.city == "x" ? 1 : 0', []],
        ['a read-strategy field over its own fields', 'via + 1', [{ name: 'via', type: 'number', compute: compute('limit * 2', 'read') }]],
    ])('CONTROL: publishes one reading %s', (_label, expression, extra) => {
        expect(withField(expression, 'write', extra as ValidatableEntity['fields']).filter(e => e.includes('reads another record'))).toEqual([]);
    });

    it('CONTROL: the same expressions publish when computed on read', () => {
        for (const expression of ['customer.base', 'items.sum(amount)', 'payments@account.sum(amount)']) {
            expect(withField(expression, 'read')).toEqual([]);
        }
    });
});

describe('a cycle through a reference field is refused, so completing a field ends', () => {
    it('refuses one across two entities, whose reference fields are not named after them', () => {
        const errors = errorsOf(
            customers(compute('account.score', 'read')),
            payments,
            accounts([{ name: 'score', type: 'number', compute: compute('customer.rating', 'read') }]),
        );
        expect(errors).toContainEqual(expect.stringContaining('Cyclic dependency detected in computed fields'));
    });

    it('refuses one through a record of its own entity', () => {
        const nodes: ValidatableEntity = {
            name: 'nodes',
            fields: [
                { name: 'parent', type: 'reference', references: 'nodes' },
                { name: 'depth', type: 'number', compute: compute('parent.depth + 1', 'read') },
            ],
        };
        expect(errorsOf(nodes)).toContainEqual(expect.stringContaining('Cyclic dependency detected in computed fields'));
    });

    it('refuses one through a forward aggregation', () => {
        const owner: ValidatableEntity = accounts([{ name: 'total', type: 'number', compute: compute('items.sum(share)', 'read') }]);
        const rows: ValidatableEntity = {
            name: 'payments',
            fields: [...payments.fields, { name: 'share', type: 'number', compute: compute('account.total', 'read') }],
        };
        expect(errorsOf(customers(compute('base', 'read')), rows, owner)).toContainEqual(expect.stringContaining('Cyclic dependency detected in computed fields'));
    });

    it('CONTROL: two entities reading each other through fields that form no cycle publish', () => {
        expect(errorsOf(
            customers(compute('account.limit', 'read')),
            payments,
            accounts([{ name: 'score', type: 'number', compute: compute('customer.rating', 'read') }]),
        )).toEqual([]);
    });
});
