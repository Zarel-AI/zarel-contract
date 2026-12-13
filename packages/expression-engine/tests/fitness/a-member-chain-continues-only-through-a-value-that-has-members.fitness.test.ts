// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The ruling of 2026-11-04: a member chain continues only through a value that has members, and
 * any other hop is refused at publish, naming the field. A chain that can only read `null` never
 * publishes, because a decision comparing that `null` does not fire. What has members is the field-type
 * vocabulary's to say, and a chain into one of those values keeps reading it.
 */

import { parseExpression } from '@zarel-ai/expression-core';
import { buildDependencyGraph, compileExpression, judgeContractExpressions, personalReadOf, type ExecutionContext, type ValidatableEntity } from '../../src/index';

const orders = (extra: ValidatableEntity['fields'] = []): ValidatableEntity => ({
    name: 'orders',
    fields: [
        { name: 'customer', type: 'reference', references: 'customers' },
        { name: 'lines', type: 'reference[]', references: 'lines' },
        { name: 'place', type: 'address' },
        { name: 'title', type: 'string' },
        { name: 'spend', type: 'currency' },
        ...extra,
    ],
});
const customers: ValidatableEntity = {
    name: 'customers',
    fields: [
        { name: 'name', type: 'string' },
        { name: 'address', type: 'address' },
        { name: 'limit', type: 'currency' },
        { name: 'position', type: 'geolocation' },
        { name: 'tags', type: 'enum[]' },
        { name: 'since', type: 'date' },
        { name: 'region', type: 'reference', references: 'regions' },
        { name: 'regions', type: 'reference[]', references: 'regions' },
        { name: 'region_rate', type: 'number', compute: { expression: 'region.rate', strategy: 'read' } },
    ],
};
const regions: ValidatableEntity = { name: 'regions', fields: [{ name: 'rate', type: 'number' }] };
const lines: ValidatableEntity = { name: 'lines', fields: [{ name: 'qty', type: 'number' }, { name: 'order', type: 'reference', references: 'orders' }] };

const computedErrors = (expression: string): readonly string[] => judgeContractExpressions(
    { entities: [] },
    [orders([{ name: 'kept', type: 'number', compute: { expression, strategy: 'read' } }]), customers, regions, lines],
    {},
).errors;
const checkErrors = (expression: string): readonly string[] => {
    const entities = [{ ...orders(), checks: [{ name: 'held', on: [{ kind: 'verb', verb: 'update' }], expression, severity: 'deny' }] }, customers, regions, lines];
    return judgeContractExpressions({ entities } as never, entities, {}).errors;
};

const THROUGH_A_REFERENCE = 'navigates through a second reference';
const NO_MEMBERS = 'which has no members';

describe('a member chain continues only through a value that has members', () => {
    describe.each([
        ['a computed field', computedErrors],
        ['a check', (expression: string): readonly string[] => checkErrors(`${expression} == 1`)],
    ])('in %s', (_site, errorsOf) => {
        it.each([
            ['a second reference', 'customer.region.rate', THROUGH_A_REFERENCE],
            ['a second list of references', 'customer.regions.rate', THROUGH_A_REFERENCE],
            ['a string', 'customer.name.x', NO_MEMBERS],
            ['a date, which a string backs', 'customer.since.x', NO_MEMBERS],
            ['an enum list, which JSON backs and has no members', 'customer.tags.x', NO_MEMBERS],
            ['a member of a value', 'customer.address.city.x', NO_MEMBERS],
            ['a value without that member', 'customer.address.x', 'whose members are \'street\', \'city\', \'state\', \'zip\', \'country\''],
            ['a list of references at the first hop', 'lines.qty', 'a list of records'],
            ['a list of references after an aggregation over it', 'lines.sum(qty) + lines.qty', 'a list of records'],
            ['a list of references before an aggregation over it', 'lines.qty + lines.sum(qty)', 'a list of records'],
            ['a value of the record itself', 'place.city', 'a field of this record'],
            ['an entity\'s name, which is no field', 'customers.name', 'navigation target \'customers\' is not reachable'],
            ['a chain inside an aggregation\'s value', 'lines.sum(customer.name.x)', NO_MEMBERS],
            ['a reference inside an aggregation\'s value', 'lines.sum(customer.region.rate)', THROUGH_A_REFERENCE],
            ['a chain inside an aggregation\'s filter', 'lines.sum(qty, customer.name.x == 1)', NO_MEMBERS],
            ['a reference inside an aggregation\'s filter', 'lines.sum(qty, customer.region.rate > 1)', THROUGH_A_REFERENCE],
            ['a member of a conditional', '(title == "a" ? customer : customer).name', 'must start from a name'],
            ['a member of a call', 'abs(1).x', 'must start from a name'],
        ])('refuses a chain through %s, once', (_hop, expression, why) => {
            const errors = errorsOf(expression);
            expect(errors).toEqual([expect.stringContaining(why)]);
        });

        it.each([
            ['a field of the reference', 'customer.name == "x" ? 1 : 0'],
            ['a computed field of the reference', 'customer.region_rate'],
            ['an address', 'customer.address.city == "x" ? 1 : 0'],
            ['a currency', 'customer.limit.amount'],
            ['a geolocation', 'customer.position.latitude'],
            ['a value inside an aggregation\'s value', 'lines.sum(customer.limit.amount)'],
            ['a value inside an aggregation\'s filter', 'lines.sum(qty, customer.address.city == "x")'],
            ['a field of the aggregated rows', 'lines.sum(qty)'],
        ])('CONTROL: publishes a read of %s', (_read, expression) => {
            expect(errorsOf(expression)).toEqual([]);
        });
    });

    it('a path inside a reverse aggregation is read from the owner, and judged there', () => {
        const owner = (expression: string): ValidatableEntity => ({ name: 'customers', fields: [...customers.fields, { name: 'kept', type: 'number', compute: { expression, strategy: 'read' } }] });
        const errorsOf = (expression: string): readonly string[] => judgeContractExpressions({ entities: [] }, [orders(), owner(expression), regions, lines], {}).errors;
        expect(errorsOf('orders@customer.count(region.rate.x > 1)')).toContainEqual(expect.stringContaining(NO_MEMBERS));
        expect(errorsOf('orders@customer.count(address.city.x > 1)')).toContainEqual(expect.stringContaining('only a reference field starts a chain'));
    });

    it('the refusal of a reference names the field and what to declare on the middle record', () => {
        expect(computedErrors('customer.region.rate')).toEqual([expect.stringContaining(
            '\'customer.region.rate\' navigates through a second reference, and an expression reads one: '
            + 'declare a read-strategy computed field on \'customers\' that reads \'region.rate\', and read that',
        )]);
    });

    it('a chain through a list of references is told to aggregate it, which publishes', () => {
        expect(computedErrors('customer.regions.rate')).toEqual([expect.stringContaining('that reads \'regions.max(rate)\', and read that')]);
        const middle: ValidatableEntity = { name: 'customers', fields: [...customers.fields, { name: 'top', type: 'number', compute: { expression: 'regions.max(rate)', strategy: 'read' } }] };
        expect(judgeContractExpressions({ entities: [] }, [orders(), middle, regions, lines], {}).errors).toEqual([]);
    });

    it('a field an aggregation reads off its rows is judged against the entity the collection holds', () => {
        expect(computedErrors('lines.sum(nope)')).toEqual([expect.stringContaining('target entity \'lines\' has no field \'nope\'')]);
        const entities = (expression: string): ValidatableEntity[] => [
            { name: 'orders', fields: [{ name: 'items', type: 'reference[]', references: 'lines' }, { name: 'kept', type: 'number', compute: { expression, strategy: 'read' } }] },
            lines,
        ];
        expect(judgeContractExpressions({ entities: [] }, entities('items.sum(nope)'), {}).errors).toEqual([expect.stringContaining('\'lines\' has no field \'nope\'')]);
        expect(judgeContractExpressions({ entities: [] }, entities('items.sum(qty)'), {}).errors).toEqual([]);
    });

    it('a member of a value has the type its schema declares, so a rule over the wrong type is refused', () => {
        expect(checkErrors('customer.limit.amount <= spend')).toEqual([expect.stringContaining('number')]);
        expect(checkErrors('persisted.spend.amount <= spend')).toEqual([expect.stringContaining('number')]);
        expect(computedErrors('customer.address.city')).toEqual([expect.stringContaining('declares type \'number\' but its expression yields \'string\'')]);
        expect(computedErrors('customer.limit.amount * 2')).toEqual([]);
    });

    it('`persisted.` is the row as stored, so it continues through a value and never through a reference', () => {
        expect(checkErrors('persisted.place.city == "x"')).toEqual([]);
        expect(checkErrors('persisted.title.x == 1')).toEqual([expect.stringContaining(NO_MEMBERS)]);
        expect(checkErrors('persisted.place.x == 1')).toEqual([expect.stringContaining('whose members are')]);
        expect(checkErrors('persisted.customer.name == 1')).toEqual([expect.stringContaining('\'persisted\' is the row as it was stored')]);
    });

    it('a chain from a value of the record itself is refused, because the evaluator loads a record per reference only', () => {
        expect(computedErrors('place.city')).toEqual([expect.stringContaining('only a reference field starts a chain')]);
    });
});

describe('a chain that stays legal reads its value, and every reader of the dependencies keeps its answer', () => {
    const context = (customer: Record<string, unknown> | null): ExecutionContext => ({
        field: () => null,
        resolve: (name) => (name === 'customer' ? customer : null),
        collection: () => [],
    });

    it('the evaluator reads a member of a JSON value on the referenced record', () => {
        const city = compileExpression(parseExpression('customer.address.city'));
        expect(city(context({ address: { city: 'Lima' } }))).toBe('Lima');
        expect(city(context({ address: null }))).toBeNull();
        expect(city(context(null))).toBeNull();
    });

    it('the cycle graph reads the value\'s field on the record it reaches', () => {
        const cyclic: ValidatableEntity[] = [
            { name: 'orders', fields: [{ name: 'customer', type: 'reference', references: 'customers' }, { name: 'place', type: 'address', compute: { expression: 'customer.address', strategy: 'read' } }] },
            { name: 'customers', fields: [{ name: 'order', type: 'reference', references: 'orders' }, { name: 'address', type: 'address', compute: { expression: 'order.place.city', strategy: 'read' } }] },
        ];
        expect(buildDependencyGraph(cyclic).detectCycles()!.length).toBeGreaterThan(0);
    });

    it('the personal read names the value, whichever of its members is read', () => {
        const holder: ValidatableEntity = { name: 'customers', fields: [{ name: 'address', type: 'address', personal: true }] };
        const reader: ValidatableEntity = { name: 'orders', fields: [{ name: 'customer', type: 'reference', references: 'customers' }] };
        expect(personalReadOf(reader, [reader, holder])(parseExpression('customer.address.city'))).toEqual({ kind: 'personal', entity: 'customers', field: 'address' });
    });
});
