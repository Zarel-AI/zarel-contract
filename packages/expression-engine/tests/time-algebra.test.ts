// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-D QI-002 (type side) — the `time` temporal algebra + aggregation typing + sibling-typed
 * literal promotion (ADR-0122 NG-D §2). A `time` is a time-of-day: `time−time→duration`,
 * `time⋛time→bool`, `min/max(time)→time`; `time±duration`, `time±number`, unary `−time`,
 * every cross-dimension mix, and `sum/avg(time)` are publish errors. A time literal promotes
 * only opposite a `time`.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { inferExpressionType, analyzeTemporalExpression } from '../src/type-inference';
import { buildTypeScope } from '../src/type-scope';
import type { ValidatableEntity } from '../src/expression-validator';

const shifts: ValidatableEntity = {
    name: 'shifts',
    fields: [
        { name: 'opens', type: 'time' },
        { name: 'closes', type: 'time' },
        { name: 'appt', type: 'datetime' },
        { name: 'due', type: 'date' },
        { name: 'span', type: 'duration' },
        { name: 'qty', type: 'number' },
    ],
};
const roster: ValidatableEntity = {
    name: 'roster',
    fields: [
        { name: 'opens', type: 'time' },
        { name: 'closes', type: 'time' },
        { name: 'appt', type: 'datetime' },
        { name: 'due', type: 'date' },
        { name: 'span', type: 'duration' },
        { name: 'qty', type: 'number' },
        { name: 'lines', type: 'reference[]', references: 'shifts' },
    ],
};
const scope = buildTypeScope(roster, [roster, shifts]);
const typeOf = (e: string): string => inferExpressionType(parseExpression(e), scope);
const errorsFor = (e: string): string[] => analyzeTemporalExpression(parseExpression(e), scope, 'computed').errors;

describe('NG-D time algebra — legal ops (QI-002)', () => {
    it('time − time → duration (signed within-day span)', () => {
        expect(typeOf('closes - opens')).toBe('duration');
        expect(errorsFor('closes - opens')).toEqual([]);
    });

    it('time ⋛ time → boolean (all six comparisons)', () => {
        for (const op of ['<', '<=', '>', '>=', '==', '!=']) {
            expect(typeOf(`opens ${op} closes`)).toBe('boolean');
            expect(errorsFor(`opens ${op} closes`)).toEqual([]);
        }
    });

    it('min/max(time) → time; count → number', () => {
        expect(typeOf('lines.min(opens)')).toBe('time');
        expect(typeOf('lines.max(closes)')).toBe('time');
        expect(errorsFor('lines.min(opens)')).toEqual([]);
    });
});

describe('NG-D time algebra — illegal ops are publish errors (QI-002)', () => {
    const illegal: Array<[string, string]> = [
        ['opens + span', 'time + duration (deferred)'],
        ['opens - span', 'time − duration (deferred)'],
        ['opens + qty', 'time + number'],
        ['-opens', 'unary −time'],
        ['opens > due', 'time ⋛ date'],
        ['opens == appt', 'time ⋛ datetime'],
        ['opens < span', 'time ⋛ duration'],
        ['lines.sum(opens)', 'sum(time)'],
        ['lines.avg(closes)', 'avg(time)'],
    ];
    for (const [expr, label] of illegal) {
        it(`${label} → error`, () => {
            expect(errorsFor(expr).length).toBeGreaterThan(0);
        });
    }
});

describe('NG-D time literal promotion (QI-002)', () => {
    it('\'09:00:00\' opposite a time promotes → boolean comparison, no error', () => {
        expect(typeOf('opens == \'09:00:00\'')).toBe('boolean');
        expect(errorsFor('opens == \'09:00:00\'')).toEqual([]);
        expect(typeOf('closes - \'09:00:00\'')).toBe('duration');
    });

    it('promoted time literal rewrites to a TimeLiteral node carrying msOfDay', () => {
        const { ast } = analyzeTemporalExpression(parseExpression('opens == \'09:00:00\''), scope, 'computed');
        // right operand promoted
        const right = (ast as { right: { type: string; msOfDay?: number } }).right;
        expect(right.type).toBe('TimeLiteral');
        expect(right.msOfDay).toBe(32_400_000);
    });

    it('a time literal opposite a date/datetime does NOT promote → mismatch error', () => {
        expect(errorsFor('due == \'09:00:00\'').length).toBeGreaterThan(0);
        expect(errorsFor('appt == \'09:00:00\'').length).toBeGreaterThan(0);
    });

    it('an out-of-range time literal opposite a time is a targeted invalid-literal error', () => {
        expect(errorsFor('opens == \'25:00:00\'').some(e => /invalid time literal/.test(e))).toBe(true);
    });
});
