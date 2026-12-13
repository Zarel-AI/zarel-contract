// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-004 — duration-typed aggregation inference. The `Aggregation` case recurses
 * into the COLLECTION scope, types the result by `(fn, innerType)`, promotes date
 * literals, and enforces the algebra uniformly:
 *   QI-001 duration/number typing + downstream `sum(...) ⋛ duration` validates
 *   QI-002 min/max dimension-preserving (incl. date)
 *   QI-003 loud rejection of sum/avg over a non-additive dimension
 *   QI-008 the intended new publish errors (deliberate tightening)
 *   QI-009 nested aggregation via recursive collectionScope
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { inferExpressionType } from '../src/type-inference';
import { validateExpression, type ValidatableEntity } from '../src/expression-validator';
import { buildTypeScope } from '../src/type-scope';

const orderItems: ValidatableEntity = {
    name: 'order_items',
    fields: [
        { name: 'span', type: 'duration' },
        { name: 'qty', type: 'number' },
        { name: 'due_date', type: 'date' },
        { name: 'start_date', type: 'date' },
        { name: 'label', type: 'string' },
        { name: 'active', type: 'boolean' },
    ],
};
const orders: ValidatableEntity = {
    name: 'orders',
    fields: [
        { name: 'items', type: 'reference[]', references: 'order_items' },
        { name: 'qty', type: 'number' },
        { name: 'min_duration', type: 'duration' },
        { name: 'start_date', type: 'date' },
    ],
};
// Nested collection chain for QI-009: companies → departments → employees.
const employees: ValidatableEntity = {
    name: 'employees',
    fields: [{ name: 'salary', type: 'number' }],
};
const departments: ValidatableEntity = {
    name: 'departments',
    fields: [{ name: 'employees', type: 'reference[]', references: 'employees' }],
};
const companies: ValidatableEntity = {
    name: 'companies',
    fields: [{ name: 'departments', type: 'reference[]', references: 'departments' }],
};

const catalog = [orders, orderItems, companies, departments, employees];

const typeOf = (expr: string, entity: ValidatableEntity): string =>
    inferExpressionType(parseExpression(expr), buildTypeScope(entity, catalog));

const errorsFor = (expr: string, entity: ValidatableEntity): string[] =>
    validateExpression(expr, entity.name, 'computed', catalog, {}).errors;

describe('NG-004 aggregation typing (QI-001, QI-002)', () => {
    it('QI-001: sum/avg of a duration inner types duration', () => {
        expect(typeOf('items.sum(span)', orders)).toBe('duration');
        expect(typeOf('items.avg(span)', orders)).toBe('duration');
    });

    it('QI-001: sum/avg of a number inner types number', () => {
        expect(typeOf('items.sum(qty)', orders)).toBe('number');
        expect(typeOf('items.avg(qty)', orders)).toBe('number');
    });

    it('QI-001: count types number', () => {
        expect(typeOf('items.count()', orders)).toBe('number');
    });

    it('QI-001: sum of a date−date span types duration', () => {
        expect(typeOf('items.sum(due_date - start_date)', orders)).toBe('duration');
    });

    it('QI-002: min/max are dimension-preserving (date → date)', () => {
        expect(typeOf('items.max(due_date)', orders)).toBe('date');
        expect(typeOf('items.min(due_date)', orders)).toBe('date');
    });

    it('QI-002: min/max preserve number and duration', () => {
        expect(typeOf('items.max(span)', orders)).toBe('duration');
        expect(typeOf('items.min(qty)', orders)).toBe('number');
    });

    it('QI-001: a downstream comparison against a duration validates (was permissive unknown)', () => {
        expect(errorsFor('items.sum(span) >= min_duration', orders)).toEqual([]);
    });

    it('QI-001: typing is real — a duration aggregation compared to a number is now rejected', () => {
        // Was silently permitted (aggregation → unknown → permissive) before NG-004.
        expect(errorsFor('items.sum(span) >= qty', orders).some(e => e.includes('illegal temporal operation'))).toBe(true);
        expect(errorsFor('items.sum(qty) >= min_duration', orders).some(e => e.includes('illegal temporal operation'))).toBe(true);
    });
});

describe('NG-004 loud rejection (QI-003) + deliberate tightening (QI-008)', () => {
    it('QI-003: sum/avg of a string is a publish error', () => {
        expect(errorsFor('items.sum(label)', orders).some(e => e.includes('sum of string'))).toBe(true);
        expect(errorsFor('items.avg(label)', orders).some(e => e.includes('avg of string'))).toBe(true);
    });

    it('QI-003: sum of a bare date instant is a publish error (non-additive)', () => {
        expect(errorsFor('items.sum(due_date)', orders).some(e => e.includes('sum of date'))).toBe(true);
    });

    it('QI-003: sum of a boolean is a publish error', () => {
        expect(errorsFor('items.sum(active)', orders).some(e => e.includes('sum of boolean'))).toBe(true);
    });

    it('QI-008: a non-promotable literal opposite a date inside a filter fails publish', () => {
        expect(errorsFor('items.count(due_date > \'soon\')', orders).length).toBeGreaterThan(0);
    });

    it('QI-008: negating a date inside an aggregation fails publish', () => {
        expect(errorsFor('items.sum(-due_date)', orders).some(e => e.includes('cannot negate a date'))).toBe(true);
    });
});

describe('NG-004 promotion inside aggregations (QI-004 JS side)', () => {
    it('a valid date literal inside a filter promotes and the aggregation stays legal', () => {
        expect(errorsFor('items.count(due_date > \'2026-01-01\')', orders)).toEqual([]);
    });
});

describe('NG-004 nested aggregation (QI-009)', () => {
    it('resolves through recursive collectionScope', () => {
        // departments.sum(employees.count()): count → number, sum(number) → number.
        expect(typeOf('departments.sum(employees.count())', companies)).toBe('number');
    });
});
