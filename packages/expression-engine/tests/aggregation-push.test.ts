// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `decideAggregationPush` — the one authority for "is this aggregation one SQL aggregate".
 *
 * Its cases used to be three predicates in the query compiler (`isSimpleAggregation`,
 * `isScalarSQLCompilable`, `isTemporalSQLEmittable`) and a `pushDecision` in record-service, and
 * their tests lived beside them. They are asked here of the one function both the computed engine
 * and the publish validator call. Each expression is the REWRITTEN AST the type pass produces —
 * what the runtime stores — so a date literal is the promoted node SQL compiles.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { decideAggregationPush, explainAggregationPushRefusal } from '../src/aggregation-push';
import type { AggregationPushDecision, AggregationPushRefusal } from '../src/aggregation-push';
import type { ValidatableEntity } from '../src/expression-validator';
import { buildTypeScope } from '../src/type-scope';
import { analyzeTemporalExpression } from '../src/type-inference';

const orderItems: ValidatableEntity = {
    name: 'order_items',
    fields: [
        { name: 'order', type: 'reference', references: 'orders' },
        { name: 'menu_item', type: 'reference', references: 'menu_items' },
        { name: 'due_date', type: 'date' },
        { name: 'start_date', type: 'date' },
        { name: 'span', type: 'duration' },
        { name: 'grace', type: 'duration' },
        { name: 'qty', type: 'number' },
        { name: 'limit', type: 'number' },
        { name: 'price', type: 'currency' },
        { name: 'other_price', type: 'currency' },
        { name: 'at', type: 'datetime' },
        { name: 'opens', type: 'time' },
        { name: 'cycle', type: 'period' },
        { name: 'label', type: 'string' },
        { name: 'done', type: 'boolean' },
    ],
};
const menuItems: ValidatableEntity = { name: 'menu_items', fields: [{ name: 'price', type: 'number' }] };
const orders: ValidatableEntity = {
    name: 'orders',
    fields: [{ name: 'items', type: 'reference[]', references: 'order_items' }],
};
const all = [orders, orderItems, menuItems];

/** The decision for `expression`, typed and rewritten in `owner`'s scope as the runtime stores it. */
function decide(expression: string, owner: ValidatableEntity = orders, entities = all): AggregationPushDecision {
    const { ast, errors } = analyzeTemporalExpression(parseExpression(expression), buildTypeScope(owner, entities), 'computed');
    // The runtime pushes only a WELL-TYPED expression; a fixture that is not one is a broken test.
    if (errors.length > 0) throw new Error(`${expression}: ${errors.join('; ')}`);
    if (ast.type !== 'Aggregation') throw new Error(`not an aggregation: ${expression}`);
    return decideAggregationPush(ast, owner, entities);
}

const refusalOf = (expression: string): AggregationPushRefusal => {
    const decision = decide(expression);
    if (decision.kind !== 'refused') throw new Error(`pushed: ${expression}`);
    return decision.refusal;
};

describe('what SQL evaluates per row (was isSimpleAggregation / isScalarSQLCompilable)', () => {
    it.each([
        'items.count()', 'items.sum(qty)', 'items.avg(qty)', 'items.min(qty)', 'items.max(qty)',
        'items.sum(qty * 2 - 1)', 'items.sum(qty, label == "x")', 'items.count(qty > 0)',
        'items.sum(-qty)', 'items.sum(qty > 0 ? qty : 0)',
    ])('pushes `%s`', (expression) => {
        expect(decide(expression).kind).toBe('push');
    });

    it.each([
        ['items.sum(menu_item.price)', 'Member'],
        ['items.sum(abs(qty))', 'Call'],
        ['items.sum(qty, abs(qty) > 1)', 'Call'],
    ])('refuses `%s`: a %s node is not per-row SQL', (expression, nodeType) => {
        const refusal = refusalOf(expression);
        expect(refusal.kind).toBe('not-per-row-sql');
        expect(refusal.kind === 'not-per-row-sql' && refusal.node.type).toBe(nodeType);
    });

    it('refuses a non-count aggregation with no value', () => {
        expect(refusalOf('items.sum()')).toEqual({ kind: 'no-value', fn: 'sum' });
    });

    it('refuses a collection that resolves to no entity', () => {
        expect(refusalOf('ghosts.count()')).toEqual({ kind: 'no-target' });
    });
});

describe('what only the engine evaluates (was isTemporalSQLEmittable)', () => {
    const engineOnly = (expression: string): string | null => {
        const refusal = refusalOf(expression);
        return refusal.kind === 'engine-only' ? refusal.operand : null;
    };

    // A coded amount is stored as `{ amount, currency_code }`: every numeric shape would cast the
    // object to `numeric`, which Postgres refuses, and the units deciding whether two amounts compare
    // at all are invisible to such a cast.
    it('never pushes a coded amount in arithmetic or a comparison, only sum, min and max of a stored field', () => {
        expect(engineOnly('items.sum(price * 2)')).toBe('coded-magnitude');
        expect(engineOnly('items.count(qty, price > other_price)')).toBe('coded-magnitude');
        expect(engineOnly('items.count(qty, qty > 1 and price > other_price)')).toBe('coded-magnitude');
    });

    // The `currency` module supplies the SQL (CodedMagnitude), so a coded amount sums, and is the
    // extreme of, a stored field in SQL: the plan names the field and the type that reads it.
    it.each(['sum', 'min', 'max'] as const)('pushes %s of a stored coded field through its type, as a coded result', (fn) => {
        const decision = decide(`items.${fn}(price)`);
        expect(decision.kind).toBe('push');
        if (decision.kind !== 'push') return;
        expect(decision.aggregate).toMatchObject({ fn, resultType: 'coded', coded: { field: 'price', type: 'currency' } });
    });

    it('keeps a filter beside a pushed coded aggregate, and refuses a coded filter', () => {
        const decision = decide('items.sum(price, qty > 1)');
        expect(decision.kind).toBe('push');
        expect(engineOnly('items.sum(price, price > other_price)')).toBe('coded-magnitude');
    });

    it('never pushes a datetime, a time of day or a calendar period', () => {
        expect(engineOnly('items.max(at)')).toBe('datetime');
        expect(engineOnly('items.count(qty, at > at)')).toBe('datetime');
        expect(engineOnly('items.max(opens)')).toBe('time');
        expect(engineOnly('items.sum(cycle)')).toBe('period');
    });

    it('does NOT push date ± duration (→ date), alone or inside a compound', () => {
        expect(engineOnly('items.max(due_date + span)')).toBe('date-shift');
        expect(engineOnly('items.max(due_date - span)')).toBe('date-shift');
        expect(engineOnly('items.sum((due_date + span) - start_date)')).toBe('date-shift');
        expect(engineOnly('items.count(qty, (due_date + span) > start_date)')).toBe('date-shift');
    });

    it('does NOT push a date-valued conditional (conservative)', () => {
        expect(engineOnly('items.max(qty > 0 ? due_date : start_date)')).toBe('date-conditional');
    });

    it.each([
        'items.sum(due_date - start_date)', 'items.sum(span + grace)', 'items.sum(span - grace)',
        'items.sum(span * qty)', 'items.sum(span / qty)', 'items.count(due_date > start_date)',
        'items.count(due_date > \'2026-01-01\')', 'items.sum(qty > 0 ? span : grace)',
    ])('pushes `%s`', (expression) => {
        expect(decide(expression).kind).toBe('push');
    });
});

describe('the result type (was record-service pushDecision)', () => {
    const resultOf = (expression: string): string => {
        const decision = decide(expression);
        return decision.kind === 'push' ? decision.aggregate.resultType : `refused:${decision.refusal.kind}`;
    };

    it('count is a number whatever it counts', () => {
        expect(resultOf('items.count()')).toBe('number');
        expect(resultOf('items.count(label == "x")')).toBe('number');
    });

    it('min/max of a date is a date instant; of a number or duration, a number', () => {
        expect(resultOf('items.max(due_date)')).toBe('date');
        expect(resultOf('items.min(due_date)')).toBe('date');
        expect(resultOf('items.max(qty)')).toBe('number');
        expect(resultOf('items.min(grace)')).toBe('number');
    });

    it('sum/avg of a number or duration (incl. a date − date span) is a number', () => {
        expect(resultOf('items.sum(grace)')).toBe('number');
        expect(resultOf('items.avg(qty)')).toBe('number');
        expect(resultOf('items.sum(due_date - start_date)')).toBe('number');
    });

    it('a string or boolean value has no SQL aggregate: the ::numeric cast fails on the first row', () => {
        expect(refusalOf('items.max(label)')).toEqual({ kind: 'value-type', fn: 'max', valueType: 'string' });
        expect(refusalOf('items.min(done)')).toEqual({ kind: 'value-type', fn: 'min', valueType: 'boolean' });
    });
});

describe('how SQL reads each value: by its type, never by its shape', () => {
    const planOf = (expression: string): unknown => {
        const decision = decide(expression);
        if (decision.kind !== 'push') throw new Error(`refused: ${expression}`);
        return decision.aggregate;
    };
    const field = (name: string, reading: string): object => ({ op: 'field', name, reading });

    // A JSONB extraction is text: read by its shape, `qty > limit` compared '10' with '9' as
    // strings, and `done == true` compared text with a boolean.
    it('two numbers compare as numbers, with no literal to say so', () => {
        expect(planOf('items.sum(qty, qty > limit)')).toEqual({
            fn: 'sum', resultType: 'number', value: field('qty', 'double'),
            filter: { op: 'order', operator: '>', left: field('qty', 'double'), right: field('limit', 'double'), reading: 'boolean' },
        });
    });

    it('a boolean is read as a boolean, and == is the engine\'s identity', () => {
        expect(planOf('items.count(qty, done == true)')).toEqual({
            fn: 'count', resultType: 'number',
            filter: {
                op: 'same', negated: false, reading: 'boolean',
                left: field('done', 'boolean'), right: { op: 'constant', value: true, reading: 'boolean' },
            },
        });
    });

    it('`== null` is the one place null is admitted', () => {
        expect(planOf('items.count(qty, label != null)')).toMatchObject({
            filter: { op: 'same', negated: true, left: field('label', 'text'), right: { op: 'null' } },
        });
    });

    it('count reads no value: the engine counts the rows its filter keeps', () => {
        expect(planOf('items.count(label)')).toEqual({ fn: 'count', resultType: 'number' });
        // Not even one SQL could not evaluate: the engine never evaluates it either.
        expect(planOf('items.count(menu_item.price, qty > 1)')).toMatchObject({ fn: 'count', filter: { op: 'order' } });
        expect(planOf('items.count(abs(qty))')).toEqual({ fn: 'count', resultType: 'number' });
    });
});

describe('what SQL would answer differently from the engine', () => {
    const divergence = (expression: string): string | null => {
        const refusal = refusalOf(expression);
        return refusal.kind === 'not-sql-equivalent' ? refusal.cause : null;
    };

    it('a remainder — the engine\'s is exact over binary floating point, and SQL has none', () => {
        expect(divergence('items.sum(qty % 2)')).toBe('remainder');
        expect(divergence('items.count(qty, qty % 2 == 0)')).toBe('remainder');
    });

    it('ordering text — the engine compares code units, the database its collation', () => {
        expect(divergence('items.sum(qty, label < "m")')).toBe('text-order');
    });

    it('an operator over types it does not take — the engine coerces', () => {
        expect(divergence('items.sum(qty, label == 9)')).toBe('operands');
        expect(divergence('items.sum(qty, qty + label == "1x")')).toBe('operands');
        expect(divergence('items.sum(qty, done > 0)')).toBe('operands');
        expect(divergence('items.sum(done ? qty : label)')).toBe('operands');
    });

    it('a text joined to a date — SQL has no text join of a value, so none is pushed to answer another text than the engine\'s', () => {
        // The engine reads `label + due_date` as `x 2026-12-10`; SQL would join the number it reads the date as.
        expect(decide('items.sum(qty, label + due_date == "x")').kind).toBe('refused');
        expect(decide('items.sum(qty, label + opens == "x")').kind).toBe('refused');
    });

    it('a non-boolean where a condition goes — the engine reads truthiness', () => {
        expect(divergence('items.sum(qty, qty)')).toBe('truthiness');
        expect(divergence('items.sum(qty, not qty)')).toBe('truthiness');
        expect(divergence('items.sum(qty, qty and done)')).toBe('truthiness');
        expect(divergence('items.sum(qty ? qty : 0)')).toBe('truthiness');
    });

    it('an operand of no type SQL can read', () => {
        expect(divergence('items.sum(qty, menu_item == 3)')).toBe('untyped');
        expect(divergence('items.sum(done ? qty : null)')).toBe('untyped');
    });
});

describe('which rows the aggregate reads', () => {
    it('a reverse aggregation reads the target rows pointing back through its back-reference', () => {
        const decision = decide('order_items@order.sum(qty)');
        expect(decision).toMatchObject({ kind: 'push', rows: { kind: 'reverse', links: [{ source: 'order_items', field: 'order', pointsAt: 'orders' }] } });
        expect(decision.kind === 'push' && decision.target.name).toBe('order_items');
    });

    /** The decision over the parsed node, as the publish validator's clause would not have stopped it. */
    const decideUntyped = (expression: string, entities = all): AggregationPushDecision => {
        const ast = parseExpression(expression);
        if (ast.type !== 'Aggregation') throw new Error(`not an aggregation: ${expression}`);
        return decideAggregationPush(ast, orders, entities);
    };

    // SQL finds the rows that point back by the references they store, so a back reference
    // that stores none would find no row, and the engine has no other evaluator for a reverse one.
    it.each([
        ['a number field', 'order_items@qty.count()', 'qty'],
        ['a field the entity does not declare', 'order_items@ghost.count()', 'ghost'],
    ])('refuses a back reference that is %s', (_case, expression, backRef) => {
        expect(decideUntyped(expression)).toEqual({ kind: 'refused', refusal: { kind: 'no-back-reference', backRef, entity: 'order_items', reason: 'not-a-reference' } });
    });

    it.each([
        ['not-a-reference', /is not a single reference field of 'order_items'/],
        ['names-no-entity', /names no entity: declare the entity it references/],
        ['not-stored', /read-strategy computed field of 'order_items'.*never stored/],
        ['sealed', /personal field of 'order_items'/],
    ] as const)('explains a back reference that is %s in the author\'s words', (reason, message) => {
        expect(explainAggregationPushRefusal({ kind: 'no-back-reference', backRef: 'order', entity: 'order_items', reason }, 'order_items')).toMatch(message);
    });

    it('refuses a back reference to no declared entity, a read-strategy one, and a personal one, whose value is sealed outside `data`', () => {
        const withBack = (back: ValidatableEntity['fields'][number]): ValidatableEntity[] => [
            orders, { ...orderItems, fields: [...orderItems.fields.filter(f => f.name !== 'order'), back] }, menuItems,
        ];
        expect(decideUntyped('order_items@order.count()', withBack({ name: 'order', type: 'reference' })))
            .toEqual({ kind: 'refused', refusal: { kind: 'no-back-reference', backRef: 'order', entity: 'order_items', reason: 'names-no-entity' } });
        expect(decideUntyped('order_items@order.count()', withBack({ name: 'order', type: 'reference', references: 'orders', compute: { expression: 'menu_item', strategy: 'read' } })))
            .toEqual({ kind: 'refused', refusal: { kind: 'no-back-reference', backRef: 'order', entity: 'order_items', reason: 'not-stored' } });
        // Computed and stored, it is a reference the record holds, and the index holds it.
        expect(decideUntyped('order_items@order.count()', withBack({ name: 'order', type: 'reference', references: 'orders', compute: { expression: 'menu_item', strategy: 'write' } })))
            .toMatchObject({ kind: 'push', rows: { kind: 'reverse', links: [{ source: 'order_items', field: 'order', pointsAt: 'orders' }] } });
        expect(decideUntyped('order_items@order.count()', withBack({ name: 'order', type: 'reference', references: 'orders', personal: true })))
            .toEqual({ kind: 'refused', refusal: { kind: 'no-back-reference', backRef: 'order', entity: 'order_items', reason: 'sealed' } });
    });

    it('a forward aggregation reads the owner field it NAMED', () => {
        expect(decide('items.sum(qty)')).toMatchObject({ rows: { kind: 'forward', collectionField: 'items' } });
    });

    it('a forward aggregation naming the target ENTITY has no target', () => {
        expect(decide('order_items.max(due_date)')).toEqual({ kind: 'refused', refusal: { kind: 'no-target' } });
    });

    it('picks the NAMED field when two point at the same target, and the entity name reaches neither', () => {
        const twoRefOwner: ValidatableEntity = {
            name: 'clients',
            fields: [
                { name: 'archived_items', type: 'reference[]', references: 'order_items' },
                { name: 'primary_items', type: 'reference[]', references: 'order_items' },
            ],
        };
        const entities = [twoRefOwner, orderItems, menuItems];
        expect(decide('primary_items.sum(qty)', twoRefOwner, entities))
            .toMatchObject({ rows: { kind: 'forward', collectionField: 'primary_items' } });
        expect(decide('order_items.sum(qty)', twoRefOwner, entities)).toEqual({ kind: 'refused', refusal: { kind: 'no-target' } });
    });
});
