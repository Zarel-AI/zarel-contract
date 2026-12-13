// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `items.max(amount)` over a `currency` published as `unknown`, and the evaluator ordered the
 * rows with a bare `>`. Over two `{ amount, currency_code }` objects that is false whatever they hold,
 * so the answer was the collection's first row, with no refusal anywhere.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import type { ExecutionContext } from '@zarel-ai/expression-core';
import { compileExpression } from '../src/expression-compiler';

const money = (amount: number, currency_code = 'USD'): { amount: number; currency_code: string } => ({ amount, currency_code });

function evaluate(expression: string, rows: Array<Record<string, unknown>>): unknown {
    const context: ExecutionContext = {
        field: () => null,
        resolve: () => null,
        collection: () => rows,
    };
    return compileExpression(parseExpression(expression))(context);
}

describe('`min` and `max` over a `currency` column', () => {
    const rows = [{ amount: money(20) }, { amount: money(50) }, { amount: money(5) }, { amount: null }];

    it('`max` answers the largest row, which is not the first', () => {
        expect(evaluate('items.max(amount)', rows)).toEqual(money(50));
    });

    it('`min` answers the smallest row, which is not the first', () => {
        expect(evaluate('items.min(amount)', rows)).toEqual(money(5));
    });

    it.each(['min', 'max'])('`%s` refuses two codes, since no rate exists', (fn) => {
        expect(() => evaluate(`items.${fn}(amount)`, [{ amount: money(10) }, { amount: money(10, 'BRL') }])).toThrow();
    });

    it('a number column is ordered as it was', () => {
        const numbers = [{ n: 2 }, { n: 9 }, { n: 1 }];
        expect(evaluate('items.max(n)', numbers)).toBe(9);
        expect(evaluate('items.min(n)', numbers)).toBe(1);
    });
});
