// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-B QI-002 (type side) — the `period` (calendar span) algebra + rewrite (ADR-0122 NG-B §2).
 * `date/datetime/period ± period` (rewritten to a CalendarOp), structural `period ==`/`!=` only
 * (no total order), `sum(period) → period`; ordered comparison, `avg`/`min`/`max`, scaling,
 * cross-dimension, and inline `−period` are publish errors. A `datetime ± period` requires the
 * datetime operand to be a field ref / datetime literal.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { inferExpressionType, analyzeTemporalExpression } from '../src/type-inference';
import { buildTypeScope } from '../src/type-scope';
import type { ValidatableEntity } from '../src/expression-validator';

const shifts: ValidatableEntity = {
    name: 'shifts',
    fields: [
        { name: 'span', type: 'period' },
        { name: 'span2', type: 'period' },
        { name: 'due', type: 'date' },
        { name: 'appt', type: 'datetime' },
        { name: 'ms', type: 'duration' },
        { name: 'qty', type: 'number' },
    ],
};
const roster: ValidatableEntity = {
    name: 'roster',
    fields: [
        { name: 'span', type: 'period' },
        { name: 'span2', type: 'period' },
        { name: 'due', type: 'date' },
        { name: 'appt', type: 'datetime' },
        { name: 'ms', type: 'duration' },
        { name: 'qty', type: 'number' },
        { name: 'lines', type: 'reference[]', references: 'shifts' },
    ],
};
const scope = buildTypeScope(roster, [roster, shifts]);
const typeOf = (e: string): string => inferExpressionType(parseExpression(e), scope);
const errorsFor = (e: string): string[] => analyzeTemporalExpression(parseExpression(e), scope, 'computed').errors;

describe('NG-B period algebra — legal ops (QI-002)', () => {
    it('date ± period → date (rewritten to a CalendarOp)', () => {
        expect(typeOf('due + span')).toBe('date');
        expect(typeOf('due - span')).toBe('date');
        expect(typeOf('span + due')).toBe('date'); // commutative +
        expect(errorsFor('due + span')).toEqual([]);
        const { ast } = analyzeTemporalExpression(parseExpression('due + span'), scope, 'computed');
        expect((ast as { type: string; leftKind?: string }).type).toBe('CalendarOp');
        expect((ast as { leftKind?: string }).leftKind).toBe('date');
    });

    it('datetime ± period → datetime (field operand)', () => {
        expect(typeOf('appt + span')).toBe('datetime');
        expect(typeOf('appt - span')).toBe('datetime');
        expect(errorsFor('appt + span')).toEqual([]);
    });

    it('period ± period → period', () => {
        expect(typeOf('span + span2')).toBe('period');
        expect(typeOf('span - span2')).toBe('period');
        expect(errorsFor('span + span2')).toEqual([]);
    });

    it('period ==/!= period → boolean (structural)', () => {
        expect(typeOf('span == span2')).toBe('boolean');
        expect(typeOf('span != span2')).toBe('boolean');
        expect(errorsFor('span == span2')).toEqual([]);
    });

    it('sum(period) → period; count → number', () => {
        expect(typeOf('lines.sum(span)')).toBe('period');
        expect(typeOf('lines.count()')).toBe('number');
        expect(errorsFor('lines.sum(span)')).toEqual([]);
    });

    it('a \'P1M\' literal promotes opposite a period/date/datetime', () => {
        expect(typeOf('span == \'P1M\'')).toBe('boolean');
        expect(typeOf('due + \'P1M\'')).toBe('date');
        expect(typeOf('appt + \'P1M\'')).toBe('datetime');
        expect(errorsFor('due + \'P1M\'')).toEqual([]);
    });
});

describe('NG-B period algebra — illegal ops are publish errors (QI-002)', () => {
    const illegal: Array<[string, string]> = [
        ['span < span2', 'ordered period comparison'],
        ['span <= span2', 'ordered period comparison'],
        ['span > span2', 'ordered period comparison'],
        ['span + ms', 'period + duration (cross-dimension)'],
        ['span + qty', 'period + number'],
        ['span * qty', 'period * number (scaling)'],
        ['-span', 'inline negate period'],
        ['lines.avg(span)', 'avg(period)'],
        ['lines.min(span)', 'min(period)'],
        ['lines.max(span)', 'max(period)'],
        ['span - due', 'period − date (not meaningful)'],
        ['lines.min(appt) + span', 'datetime±period on a non-field datetime operand'],
    ];
    for (const [expr, label] of illegal) {
        it(`${label} → error`, () => {
            expect(errorsFor(expr).length).toBeGreaterThan(0);
        });
    }

    it('a period literal opposite a non-partner temporal (duration) → mismatch error', () => {
        // 'P1M' only promotes opposite period/date/datetime; opposite a `duration` it stays a
        // string → `duration ⋛ string` → reject. (A number-vs-string compare is legacy-permitted.)
        expect(errorsFor('ms == \'P1M\'').length).toBeGreaterThan(0);
    });
});
