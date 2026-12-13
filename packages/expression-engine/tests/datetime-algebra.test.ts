// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-003 QI-006 — the `datetime` temporal algebra + aggregation typing + sibling-typed
 * literal promotion. `datetime` is a moment: `datetime−datetime→duration`,
 * `datetime±duration→datetime`, `datetime⋛datetime→bool`; cross-dimension and unary
 * negate are publish errors; `min`/`max`→datetime, `sum`/`avg`→loud error. Literal
 * promotion dispatches on the sibling's type.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { inferExpressionType, analyzeTemporalExpression } from '../src/type-inference';
import { buildTypeScope } from '../src/type-scope';
import type { ValidatableEntity } from '../src/expression-validator';

const items: ValidatableEntity = {
    name: 'items',
    fields: [
        { name: 'appt', type: 'datetime' },
        { name: 'appt2', type: 'datetime' },
        { name: 'due', type: 'date' },
        { name: 'span', type: 'duration' },
        { name: 'qty', type: 'number' },
    ],
};
const owner: ValidatableEntity = {
    name: 'orders',
    fields: [
        { name: 'appt', type: 'datetime' },
        { name: 'appt2', type: 'datetime' },
        { name: 'due', type: 'date' },
        { name: 'span', type: 'duration' },
        { name: 'qty', type: 'number' },
        { name: 'lines', type: 'reference[]', references: 'items' },
    ],
};
const catalog = [owner, items];
const scope = buildTypeScope(owner, catalog);

const typeOf = (e: string): string => inferExpressionType(parseExpression(e), scope);
const errorsFor = (e: string): string[] => analyzeTemporalExpression(parseExpression(e), scope, 'computed').errors;

describe('NG-003 datetime algebra (QI-006)', () => {
    it('datetime − datetime → duration', () => {
        expect(typeOf('appt - appt2')).toBe('duration');
    });
    it('datetime ± duration → datetime', () => {
        expect(typeOf('appt + span')).toBe('datetime');
        expect(typeOf('appt - span')).toBe('datetime');
        expect(typeOf('span + appt')).toBe('datetime');
    });
    it('datetime ⋛ datetime → boolean (no error)', () => {
        expect(typeOf('appt > appt2')).toBe('boolean');
        expect(errorsFor('appt >= appt2')).toEqual([]);
    });
    it('cross-dimension is a publish error', () => {
        expect(errorsFor('appt > due').some(e => e.includes('illegal temporal operation'))).toBe(true);   // datetime ⋛ date
        expect(errorsFor('appt + qty').some(e => e.includes('illegal temporal operation'))).toBe(true);   // datetime + number
        expect(errorsFor('appt + due').length).toBeGreaterThan(0);                                        // datetime + date
    });
    it('negating a datetime is a publish error', () => {
        expect(errorsFor('-appt').some(e => e.includes('cannot negate a datetime'))).toBe(true);
    });
});

describe('NG-003 datetime aggregation typing (QI-006)', () => {
    it('min/max of a datetime → datetime', () => {
        expect(typeOf('lines.max(appt)')).toBe('datetime');
        expect(typeOf('lines.min(appt)')).toBe('datetime');
    });
    it('sum/avg of a datetime → loud publish error', () => {
        expect(errorsFor('lines.sum(appt)').some(e => e.includes('sum of datetime'))).toBe(true);
        expect(errorsFor('lines.avg(appt)').some(e => e.includes('avg of datetime'))).toBe(true);
    });
    it('sum of a datetime−datetime span → duration', () => {
        expect(typeOf('lines.sum(appt - appt2)')).toBe('duration');
    });
});

describe('NG-003 sibling-typed literal promotion (QI-006)', () => {
    it('a datetime literal opposite a datetime promotes (compares by instant)', () => {
        expect(errorsFor('appt > \'2026-11-05T09:00:00[America/New_York]\'')).toEqual([]);
        expect(typeOf('appt > \'2026-11-05T09:00:00[America/New_York]\'')).toBe('boolean');
    });
    it('a zoneless datetime literal is a publish error (must be explicitly zoned)', () => {
        expect(errorsFor('appt == \'2026-03-08T09:00:00\'').some(e => e.includes('requires an explicit zone'))).toBe(true);
    });
    it('a fixed-offset/Z datetime literal opposite a datetime promotes', () => {
        expect(errorsFor('appt == \'2026-03-18T14:30:00Z\'')).toEqual([]);
    });
    it('a date-only literal opposite a datetime is a publish error (mismatch)', () => {
        expect(errorsFor('appt > \'2026-01-01\'').length).toBeGreaterThan(0);
    });
    it('a time-bearing literal opposite a date is a publish error (mismatch, clean split)', () => {
        expect(errorsFor('due > \'2026-01-01T09:00:00Z\'').length).toBeGreaterThan(0);
    });
    it('a date-only literal opposite a date still promotes (NG-006 unchanged)', () => {
        expect(errorsFor('due > \'2026-01-01\'')).toEqual([]);
    });
    it('a calendar-invalid datetime literal is a targeted error', () => {
        expect(errorsFor('appt > \'2026-02-30T09:00:00Z\'').some(e => e.includes('invalid datetime literal'))).toBe(true);
    });
});
