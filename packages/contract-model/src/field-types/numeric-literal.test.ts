// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The number-backed types read a caller literal as a number OR as text spelling a decimal,
 * because a query string carries every scalar as text. One normalizer, held to all three types.
 */
import { normalizeNumericLiteral } from './numeric-literal.js';
import numberType from './types/number.js';
import duration from './types/duration.js';
import reference from './types/reference.js';

describe('normalizeNumericLiteral', () => {
    it.each([
        [5, '5'], [5.5, '5.5'], [-2, '-2'],
        ['5', '5'], [' 5 ', '5'], ['05', '05'], ['5.0', '5.0'], ['+.5', '+.5'], ['1e3', '1e3'], ['5.', '5.'],
        // Kept as written, so a number past a float's precision is not rounded onto its neighbour.
        ['9007199254740993', '9007199254740993'],
    ])('%p is the literal %p', (value, stored) => {
        expect(normalizeNumericLiteral(value)).toBe(stored);
    });

    it.each([
        ['5abc'], ['0x10'], [''], ['.'], ['1e'], ['Infinity'], ['1e999'], [Number.NaN], [Number.POSITIVE_INFINITY], [true], [null], [{}],
    ])('%p can never match', (value) => {
        expect(normalizeNumericLiteral(value)).toBeNull();
    });

    it('decides a long value in linear time, where `\\d+\\.?\\d*` backtracked for seconds', () => {
        const started = performance.now();
        expect(normalizeNumericLiteral(`${'1'.repeat(200_000)}x`)).toBeNull();
        // Linear: well under a millisecond. The ambiguous pattern took ~40 s on this input.
        expect(performance.now() - started).toBeLessThan(2000);
    });

    it('is the literal of every number-backed type', () => {
        for (const m of [numberType, duration, reference]) {
            expect(m.SqlComparable.normalizeLiteral).toBe(normalizeNumericLiteral);
        }
    });
});
