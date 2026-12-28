// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A rule reads a date, a date-time and a time as the text they are stored as. `2026-12-21` read as a number is 2026,
 * so a rule comparing two dates of one year answered as if they were the same day.
 */
import { failClosedBinary, toNumber } from '../src/index.js';

describe('two temporal values under a fail-closed rule', () => {
    it.each([
        ['a stored date against a slot\'s date', '2026-12-21T00:00:00.000Z', '2026-12-20', 1],
        ['two dates of one year', '2026-03-01', '2026-11-01', -1],
        ['one date stored two ways', '2026-12-20T00:00:00.000Z', '2026-12-20', 0],
        ['two date-times in two zones', '2027-01-13T10:00:00+01:00[Europe/Madrid]', '2027-01-13T09:30:00Z', -1],
        ['one instant in two zones', '2027-01-13T10:00:00+01:00[Europe/Madrid]', '2027-01-13T09:00:00Z', 0],
        ['two times of day', '09:30:00', '09:45:00', -1],
    ])('orders and equates %s', (_what, left, right, order) => {
        const answers = (['<', '<=', '==', '!=', '>=', '>'] as const).map((op) => failClosedBinary(op, left, right, null));
        expect(answers).toEqual([order < 0, order <= 0, order === 0, order !== 0, order >= 0, order > 0]);
    });

    it('takes one from another as the milliseconds between them', () => {
        expect(failClosedBinary('-', '2026-12-21', '2026-12-20', null)).toBe(86_400_000);
    });

    it.each(['2026-12-21', '12 units', ''])('reads no number out of the start of %p', (text) => {
        expect(() => toNumber(text, 'left')).toThrow();
    });

    it('refuses a date against a number, and still reads a number written as text', () => {
        expect(() => failClosedBinary('<=', '2026-12-21', 2026, null)).toThrow();
        expect(failClosedBinary('<=', '12.5', 13, null)).toBe(true);
    });
});
