// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0153 Amendment 1 D1 — `personalReadOf` names the first `personal` field an expression
 * reads, whatever form the read takes, so a value derived from one is never kept in the clear: a
 * stored computed field is refused at publish, and a refused check's `details` render it redacted.
 * Each name is resolved where the evaluator resolves it: inside an aggregation a bare name is the
 * aggregated row's field, and a path or a nested aggregation is still the owning record's
 * (`createRecordContext`). Each form beside a control over a plain field, which reads none.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { keptReadOf, personalReadOf } from '../src/personal-read';
import { judgeContractExpressions, type ValidatableEntity, type ValidatableField } from '../src/expression-validator';

const payees: ValidatableEntity = {
    name: 'payees',
    fields: [
        { name: 'email', type: 'string', personal: true },
        { name: 'name', type: 'string' },
        { name: 'home', type: 'address', personal: true },
        { name: 'shown', type: 'string', compute: { expression: 'email', strategy: 'read' } },
        { name: 'label', type: 'string', compute: { expression: 'name', strategy: 'read' } },
    ],
};
const items: ValidatableEntity = {
    name: 'items',
    fields: [
        { name: 'amount', type: 'number' },
        { name: 'cost', type: 'number', personal: true },
    ],
};
const transferFields: readonly ValidatableField[] = [
    { name: 'payee', type: 'reference', references: 'payees' },
    { name: 'lines', type: 'reference[]', references: 'items' },
    { name: 'salary', type: 'number', personal: true },
    { name: 'units', type: 'number' },
    { name: 'vendor', type: 'reference', references: 'vendors' },
];
const transfers: ValidatableEntity = { name: 'transfers', fields: transferFields };
const all = [payees, items, transfers];

const readOf = (owner: ValidatableEntity, expression: string): ReturnType<ReturnType<typeof personalReadOf>> =>
    personalReadOf(owner, all)(parseExpression(expression));

describe('personalReadOf names the personal field an expression reads (ADR-0153 Amendment 1 D1)', () => {
    it.each([
        ['a local field', transfers, 'salary', 'transfers', 'salary'],
        ['inside an operator and a call', transfers, 'abs(salary) > 1', 'transfers', 'salary'],
        ['in a conditional\'s branch', transfers, 'units > 1 ? salary : units', 'transfers', 'salary'],
        ['the record before the write', transfers, 'persisted.salary != salary', 'transfers', 'salary'],
        ['through a reference', transfers, 'payee.email', 'payees', 'email'],
        ['a member of a personal value', payees, 'home.city', 'payees', 'home'],
        ['through a read-strategy computed field', transfers, 'payee.shown', 'payees', 'email'],
        ['an aggregation\'s value', transfers, 'lines.max(cost)', 'items', 'cost'],
        ['an aggregation\'s filter', transfers, 'lines.count(cost > 1)', 'items', 'cost'],
        // The evaluator reads a path inside an aggregation from the OWNING record.
        ['a path inside an aggregation, read from the owner', transfers, 'lines.sum(payee.email)', 'payees', 'email'],
        ['a persisted read inside an aggregation, read from the owner', transfers, 'lines.max(persisted.salary)', 'transfers', 'salary'],
        ['a nested aggregation, over the owner\'s collection', transfers, 'lines.max(lines.max(cost))', 'items', 'cost'],
    ])('%s', (_form, owner, expression, entity, field) => {
        expect(readOf(owner, expression)).toEqual({ kind: 'personal', entity, field });
    });

    it.each([
        ['a plain field', transfers, 'units'],
        ['a plain field the record had before the write', transfers, 'persisted.units'],
        ['a plain field through a reference', transfers, 'payee.name'],
        ['a read-strategy field over a plain one', transfers, 'payee.label'],
        ['an aggregation over a plain field', transfers, 'lines.sum(amount)'],
        ['a plain path inside an aggregation', transfers, 'lines.sum(amount) + lines.count(payee.name == "a")'],
        ['a count, which reads no value', transfers, 'lines.count()'],
        ['who makes the write', transfers, 'actor.user_name'],
    ])('CONTROL: %s reads none', (_form, owner, expression) => {
        expect(readOf(owner, expression)).toBeUndefined();
    });

    it.each([
        ['a reference to an entity the catalog does not hold', 'vendor.name', 'vendor.name'],
        ['a name the entity does not declare', 'nickname', 'nickname'],
        // `amount` is the rows' field, never the owner's: as a path's root it names nothing there.
        ['a path inside an aggregation naming a field only the rows declare', 'lines.max(amount.x)', 'amount.x'],
    ])('%s is unresolved, which a reader treats as personal', (_form, expression, path) => {
        expect(readOf(transfers, expression)).toEqual({ kind: 'unresolved', entity: 'transfers', path });
    });

    it('a member of a computed value is unresolved: no declaration says what record it is', () => {
        expect(readOf(transfers, '(units > 0 ? payee : payee).email'))
            .toEqual({ kind: 'unresolved', entity: 'transfers', path: 'email' });
    });

    it('a read-strategy field that reads itself ends', () => {
        const looping: ValidatableEntity = {
            name: 'loops',
            fields: [{ name: 'self', type: 'string', compute: { expression: 'self', strategy: 'read' } }],
        };
        expect(personalReadOf(looping, [looping])(parseExpression('self'))).toBeUndefined();
    });
});

describe('publish refuses a stored computed field through the same judge', () => {
    const withStored = (expression: string): ValidatableEntity => ({
        name: 'transfers',
        fields: [...transferFields.filter(f => f.name !== 'vendor'), { name: 'kept', type: 'number', compute: { expression, strategy: 'write' } }],
    });
    const errorsOf = (expression: string): readonly string[] =>
        judgeContractExpressions({ entities: [] }, [payees, items, withStored(expression)], {}).errors;

    it('refuses one reading a personal field through a path inside an aggregation', () => {
        // The removed dependency-graph walk refused this; the first cut of the judge read `payee` on the rows.
        expect(errorsOf('lines.max(payee.email)')).toContainEqual(expect.stringContaining(
            'computed field \'kept\' is stored (strategy: write) and reads the personal field \'payees.email\'',
        ));
    });

    it('refuses one reading a personal field of the aggregated rows', () => {
        expect(errorsOf('lines.max(cost)')).toContainEqual(expect.stringContaining('reads the personal field \'items.cost\''));
    });

    it('a member of a computed value is refused once, by the scope belt', () => {
        expect(errorsOf('(units > 0 ? payee : payee).email')).toEqual([
            expect.stringContaining('a member chain at \'computed\' must start from a name'),
        ]);
    });

    it('a read the judge cannot place is refused once, by the reference pass', () => {
        const errors = errorsOf('lines.max(amount.x)');
        expect(errors.length).toBeGreaterThan(0);
        expect(errors.filter(e => e.includes('reads the personal field'))).toEqual([]);
    });

    it('CONTROL: publishes one reading only plain fields, with no error at all', () => {
        expect(errorsOf('abs(units) + units')).toEqual([]);
    });
});

// ADR-0153 Amendment 14: a person's name is no `personal` value, so a computation may read it, and a
// row no erasure reaches may not keep it.
describe('what a kept row may hold of a read: a person\'s name too', () => {
    const users: ValidatableEntity = { name: 'users', fields: [{ name: 'name', type: 'string' }, { name: 'tier', type: 'string' }] };
    const orders: ValidatableEntity = { name: 'orders', fields: [
        { name: 'name', type: 'string' },
        { name: 'buyer', type: 'reference', references: 'users' },
    ] };
    const read = (owner: ValidatableEntity, expression: string, judge = keptReadOf): ReturnType<ReturnType<typeof keptReadOf>> =>
        judge(owner, [users, orders])(parseExpression(expression));

    it('judges the name, its own and through a reference, and leaves the publish judge as it was', () => {
        expect(read(users, 'name')).toEqual({ kind: 'personal', entity: 'users', field: 'name' });
        expect(read(orders, 'buyer.name')).toEqual({ kind: 'personal', entity: 'users', field: 'name' });
        expect(read(orders, 'buyer.name', personalReadOf)).toBeUndefined();
    });

    it('judges a stored computation that copied the name, which the publish judge does not follow', () => {
        const stored: ValidatableEntity = { name: 'carts', fields: [
            { name: 'buyer', type: 'reference', references: 'users' },
            { name: 'buyer_name', type: 'string', compute: { strategy: 'write', expression: 'buyer.name' } },
        ] };
        expect(keptReadOf(stored, [users, stored])(parseExpression('buyer_name'))).toEqual({ kind: 'personal', entity: 'users', field: 'name' });
        expect(personalReadOf(stored, [users, stored])(parseExpression('buyer_name'))).toBeUndefined();
    });

    it('CONTROL: another field of a person, and another entity\'s `name`, read none', () => {
        expect(read(users, 'tier')).toBeUndefined();
        expect(read(orders, 'name')).toBeUndefined();
    });
});
