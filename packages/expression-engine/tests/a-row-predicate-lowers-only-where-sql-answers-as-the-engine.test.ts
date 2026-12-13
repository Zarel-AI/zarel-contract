// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `lowerRowPredicate` (ADR-0150 phase 3) — a check's predicate over one stored row, lowered to
 * the SQL the publication plan counts with, by the same authority that lowers an aggregation's
 * filter. It lowers what SQL answers as the engine does and refuses the rest, so the plan counts
 * exactly where it can and estimates everywhere else.
 *
 * And the same reader refuses a read-strategy computed field in an aggregation: SQL reads the stored
 * row, and that field is never stored, so a pushed aggregate read it as null on every row.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { decideAggregationPush, lowerRowPredicate } from '../src/aggregation-push';
import type { RowPredicateLowering } from '../src/aggregation-push';
import type { ValidatableEntity } from '../src/expression-validator';
import { buildTypeScope } from '../src/type-scope';
import { analyzeTemporalExpression } from '../src/type-inference';

const clients: ValidatableEntity = { name: 'clients', fields: [{ name: 'tier', type: 'string' }] };
const orders: ValidatableEntity = {
    name: 'orders',
    fields: [
        { name: 'client', type: 'reference', references: 'clients' },
        { name: 'amount', type: 'number' },
        { name: 'limit', type: 'number' },
        { name: 'region', type: 'string' },
        { name: 'paid', type: 'boolean' },
        { name: 'placed_at', type: 'datetime' },
        { name: 'due', type: 'date' },
        { name: 'doubled', type: 'number', compute: { expression: 'amount * 2', strategy: 'write' } },
        { name: 'headroom', type: 'number', compute: { expression: 'limit - amount', strategy: 'read' } },
    ],
};
const all = [orders, clients];

/** The lowering of `expression`, rewritten in the scope of `orders` as the write path evaluates it. */
function lowering(expression: string): RowPredicateLowering {
    const { ast, errors } = analyzeTemporalExpression(parseExpression(expression), buildTypeScope(orders, all), 'check');
    if (errors.length > 0) throw new Error(`${expression}: ${errors.join('; ')}`);
    return lowerRowPredicate(ast, orders, all);
}

describe('a check predicate lowers to SQL where SQL answers what the engine answers', () => {
    it('lowers a conjunction of comparisons over stored fields, keeping both conjuncts', () => {
        expect(lowering('amount > limit and region == "eu"')).toEqual({
            kind: 'lowered',
            value: {
                op: 'and',
                reading: 'boolean',
                left: {
                    op: 'order', operator: '>', reading: 'boolean',
                    left: { op: 'field', name: 'amount', reading: 'double' },
                    right: { op: 'field', name: 'limit', reading: 'double' },
                },
                right: {
                    op: 'same', negated: false, reading: 'boolean',
                    left: { op: 'field', name: 'region', reading: 'text' },
                    right: { op: 'constant', value: 'eu', reading: 'text' },
                },
            },
        });
    });

    it.each([
        'region == null or amount >= 10',
        'not paid',
        'doubled > 100',
        'due < "2026-01-01"',
        'amount > 0 ? paid : region != "eu"',
    ])('lowers `%s`', (expression) => {
        expect(lowering(expression).kind).toBe('lowered');
    });

    it.each([
        ['client.tier == "gold"', 'not-per-row-sql'],
        ['persisted.amount < amount', 'not-per-row-sql'],
        ['abs(amount) > 10', 'not-per-row-sql'],
        ['headroom < 0', 'not-stored'],
        ['placed_at == null', 'engine-only'],
        ['region < "m"', 'not-sql-equivalent'],
        ['region', 'not-sql-equivalent'],
        ['amount % 2 == 1', 'not-sql-equivalent'],
    ])('refuses `%s` (%s), so the plan estimates it instead', (expression, kind) => {
        const lowered = lowering(expression);
        expect(lowered.kind === 'refused' && lowered.refusal.kind).toBe(kind);
    });
});

describe('an aggregation reads only what the target row stores', () => {
    const accounts: ValidatableEntity = { name: 'accounts', fields: [{ name: 'orders', type: 'reference[]', references: 'orders' }] };
    const decide = (expression: string): ReturnType<typeof decideAggregationPush> => {
        const entities = [accounts, ...all];
        const { ast, errors } = analyzeTemporalExpression(parseExpression(expression), buildTypeScope(accounts, entities), 'computed');
        if (errors.length > 0 || ast.type !== 'Aggregation') throw new Error(`${expression}: ${errors.join('; ')}`);
        return decideAggregationPush(ast, accounts, entities);
    };

    it('refuses a read-strategy field as the value or in the filter, which SQL would read as null', () => {
        for (const expression of ['orders.sum(headroom)', 'orders.count(amount, headroom < 0)']) {
            const decision = decide(expression);
            expect([expression, decision.kind === 'refused' && decision.refusal.kind]).toEqual([expression, 'not-stored']);
        }
    });

    it('pushes a write-strategy field, which the row stores', () => {
        expect(decide('orders.sum(doubled)').kind).toBe('push');
    });
});
