// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Expression compiler tests (ADR-0056).
 * Validates compiled closure correctness, null propagation, and aggregation.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import {
    compileExpression,
    ExpressionCache,
} from '../src/expression-compiler';
import type { ExecutionContext } from '../src/expression-compiler';

function makeCtx(
    fields: Record<string, unknown> = {},
    refs: Record<string, Record<string, unknown> | null> = {},
    collections: Record<string, ReadonlyArray<Record<string, unknown>>> = {},
): ExecutionContext {
    return {
        field: (name) => fields[name] ?? null,
        resolve: (entity) => refs[entity] ?? null,
        collection: (entity) => collections[entity] ?? [],
    };
}

describe('Expression Compiler', () => {
    // ================================================================
    // Literals
    // ================================================================
    describe('literals', () => {
        it('should evaluate number literal', () => {
            const fn = compileExpression(parseExpression('42'));
            expect(fn(makeCtx())).toBe(42);
        });

        it('should evaluate boolean literal', () => {
            const fn = compileExpression(parseExpression('true'));
            expect(fn(makeCtx())).toBe(true);
        });
    });

    // ================================================================
    // Field references
    // ================================================================
    describe('field references', () => {
        it('should read field value from context', () => {
            const fn = compileExpression(parseExpression('quantity'));
            expect(fn(makeCtx({ quantity: 5 }))).toBe(5);
        });

        it('should return null for missing field', () => {
            const fn = compileExpression(parseExpression('missing'));
            expect(fn(makeCtx())).toBeNull();
        });
    });

    // ================================================================
    // Arithmetic with null propagation
    // ================================================================
    describe('arithmetic', () => {
        it('should compute quantity * unit_price', () => {
            const fn = compileExpression(parseExpression('quantity * unit_price'));
            expect(fn(makeCtx({ quantity: 3, unit_price: 10 }))).toBe(30);
        });

        it('should propagate null in multiplication', () => {
            const fn = compileExpression(parseExpression('quantity * unit_price'));
            expect(fn(makeCtx({ quantity: 3 }))).toBeNull();
        });

        it('should compute addition', () => {
            const fn = compileExpression(parseExpression('subtotal + tax'));
            expect(fn(makeCtx({ subtotal: 100, tax: 15 }))).toBe(115);
        });

        it('should compute subtraction', () => {
            const fn = compileExpression(parseExpression('total - discount'));
            expect(fn(makeCtx({ total: 100, discount: 20 }))).toBe(80);
        });

        it('should handle division by zero', () => {
            const fn = compileExpression(parseExpression('total / count'));
            expect(fn(makeCtx({ total: 100, count: 0 }))).toBeNull();
        });

        it('should compute complex expression with precedence', () => {
            const fn = compileExpression(parseExpression('(a + b) * c'));
            expect(fn(makeCtx({ a: 2, b: 3, c: 4 }))).toBe(20);
        });

        it('should compute modulo', () => {
            const fn = compileExpression(parseExpression('total % 3'));
            expect(fn(makeCtx({ total: 10 }))).toBe(1);
        });
    });

    // ================================================================
    // Navigation (member access)
    // ================================================================
    describe('navigation', () => {
        it('should navigate to referenced record field', () => {
            const fn = compileExpression(parseExpression('menu_item.price'));
            const ctx = makeCtx({}, { menu_item: { price: 25.50 } });
            expect(fn(ctx)).toBe(25.50);
        });

        it('should return null when referenced record is null', () => {
            const fn = compileExpression(parseExpression('menu_item.price'));
            const ctx = makeCtx({}, { menu_item: null });
            expect(fn(ctx)).toBeNull();
        });

        it('should compute navigation in arithmetic', () => {
            const fn = compileExpression(parseExpression('menu_item.price * quantity'));
            const ctx = makeCtx(
                { quantity: 3 },
                { menu_item: { price: 10 } },
            );
            expect(fn(ctx)).toBe(30);
        });

        it('should return null for missing property on record', () => {
            const fn = compileExpression(parseExpression('menu_item.price'));
            const ctx = makeCtx({}, { menu_item: { name: 'Burger' } });
            expect(fn(ctx)).toBeNull();
        });
    });

    // ================================================================
    // Comparison
    // ================================================================
    describe('comparison', () => {
        it('should evaluate equality', () => {
            const fn = compileExpression(parseExpression('status == "active"'));
            expect(fn(makeCtx({ status: 'active' }))).toBe(true);
            expect(fn(makeCtx({ status: 'inactive' }))).toBe(false);
        });

        it('should evaluate inequality', () => {
            const fn = compileExpression(parseExpression('status != "active"'));
            expect(fn(makeCtx({ status: 'inactive' }))).toBe(true);
        });

        it('should evaluate greater-than', () => {
            const fn = compileExpression(parseExpression('amount > 100'));
            expect(fn(makeCtx({ amount: 150 }))).toBe(true);
            expect(fn(makeCtx({ amount: 50 }))).toBe(false);
        });

        it('should propagate null in comparison', () => {
            const fn = compileExpression(parseExpression('amount > 100'));
            expect(fn(makeCtx({}))).toBeNull();
        });
    });

    // ================================================================
    // Logical
    // ================================================================
    describe('logical', () => {
        it('should evaluate "and" short-circuit', () => {
            const fn = compileExpression(parseExpression('active and verified'));
            expect(fn(makeCtx({ active: true, verified: true }))).toBe(true);
            expect(fn(makeCtx({ active: false, verified: true }))).toBe(false);
        });

        it('should evaluate "or" short-circuit', () => {
            const fn = compileExpression(parseExpression('active or verified'));
            expect(fn(makeCtx({ active: false, verified: true }))).toBe(true);
            expect(fn(makeCtx({ active: false, verified: false }))).toBe(false);
        });

        it('should evaluate "not"', () => {
            const fn = compileExpression(parseExpression('not active'));
            expect(fn(makeCtx({ active: true }))).toBe(false);
            expect(fn(makeCtx({ active: false }))).toBe(true);
        });
    });

    // ================================================================
    // Aggregation
    // ================================================================
    describe('aggregation', () => {
        const lineItems = [
            { amount: 10, status: 'active' },
            { amount: 20, status: 'active' },
            { amount: 30, status: 'cancelled' },
        ];

        it('should compute sum', () => {
            const fn = compileExpression(parseExpression('line_items.sum(amount)'));
            const ctx = makeCtx({}, {}, { line_items: lineItems });
            expect(fn(ctx)).toBe(60);
        });

        it('should compute count', () => {
            const fn = compileExpression(parseExpression('line_items.count()'));
            const ctx = makeCtx({}, {}, { line_items: lineItems });
            expect(fn(ctx)).toBe(3);
        });

        it('should compute avg', () => {
            const fn = compileExpression(parseExpression('line_items.avg(amount)'));
            const ctx = makeCtx({}, {}, { line_items: lineItems });
            expect(fn(ctx)).toBe(20);
        });

        it('should compute min', () => {
            const fn = compileExpression(parseExpression('line_items.min(amount)'));
            const ctx = makeCtx({}, {}, { line_items: lineItems });
            expect(fn(ctx)).toBe(10);
        });

        it('should compute max', () => {
            const fn = compileExpression(parseExpression('line_items.max(amount)'));
            const ctx = makeCtx({}, {}, { line_items: lineItems });
            expect(fn(ctx)).toBe(30);
        });

        it('should compute filtered sum', () => {
            const fn = compileExpression(parseExpression('line_items.sum(amount, status == "active")'));
            const ctx = makeCtx({}, {}, { line_items: lineItems });
            expect(fn(ctx)).toBe(30);
        });

        it('should return 0 for count on empty collection', () => {
            const fn = compileExpression(parseExpression('line_items.count()'));
            const ctx = makeCtx({}, {}, { line_items: [] });
            expect(fn(ctx)).toBe(0);
        });

        it('should return null for sum on empty collection', () => {
            const fn = compileExpression(parseExpression('line_items.sum(amount)'));
            const ctx = makeCtx({}, {}, { line_items: [] });
            expect(fn(ctx)).toBeNull();
        });
    });

    // ================================================================
    // Conditional (ternary)
    // ================================================================
    describe('conditional', () => {
        it('should evaluate ternary — consequent branch', () => {
            const fn = compileExpression(parseExpression('quantity > 10 ? quantity * 0.9 : quantity'));
            expect(fn(makeCtx({ quantity: 20 }))).toBe(18);
        });

        it('should evaluate ternary — alternate branch', () => {
            const fn = compileExpression(parseExpression('quantity > 10 ? quantity * 0.9 : quantity'));
            expect(fn(makeCtx({ quantity: 5 }))).toBe(5);
        });
    });

    // ================================================================
    // Built-in functions
    // ================================================================
    describe('functions', () => {
        it('should compute abs', () => {
            const fn = compileExpression(parseExpression('abs(balance)'));
            expect(fn(makeCtx({ balance: -42 }))).toBe(42);
        });

        it('should compute round', () => {
            const fn = compileExpression(parseExpression('round(price)'));
            expect(fn(makeCtx({ price: 3.7 }))).toBe(4);
        });

        it('should return null for abs of null', () => {
            const fn = compileExpression(parseExpression('abs(missing)'));
            expect(fn(makeCtx({}))).toBeNull();
        });
    });

    // ================================================================
    // ExpressionCache
    // ================================================================
    describe('ExpressionCache', () => {
        it('should cache and retrieve compiled expressions', () => {
            const cache = new ExpressionCache();
            const compiled = compileExpression(parseExpression('a + b'));
            cache.set('engine', { kind: 'field', tenant: 't1', entity: 'orders', field: 'total' }, compiled);

            expect(cache.get('engine', { kind: 'field', tenant: 't1', entity: 'orders', field: 'total' })).toBe(compiled);
            expect(cache.size).toBe(1);
        });

        it('should return undefined for cache miss', () => {
            const cache = new ExpressionCache();
            expect(cache.get('engine', { kind: 'field', tenant: 't1', entity: 'orders', field: 'total' })).toBeUndefined();
        });

        it('should invalidate by tenant', () => {
            const cache = new ExpressionCache();
            const c1 = compileExpression(parseExpression('a'));
            const c2 = compileExpression(parseExpression('b'));
            cache.set('engine', { kind: 'field', tenant: 't1', entity: 'orders', field: 'total' }, c1);
            cache.set('engine', { kind: 'field', tenant: 't2', entity: 'orders', field: 'total' }, c2);

            cache.invalidateTenant('t1');
            expect(cache.get('engine', { kind: 'field', tenant: 't1', entity: 'orders', field: 'total' })).toBeUndefined();
            expect(cache.get('engine', { kind: 'field', tenant: 't2', entity: 'orders', field: 'total' })).toBe(c2);
        });

        it('should invalidate all', () => {
            const cache = new ExpressionCache();
            cache.set('engine', { kind: 'field', tenant: 't1', entity: 'orders', field: 'total' }, compileExpression(parseExpression('a')));
            cache.set('engine', { kind: 'field', tenant: 't2', entity: 'orders', field: 'total' }, compileExpression(parseExpression('b')));

            cache.invalidateAll();
            expect(cache.size).toBe(0);
        });
    });
});
