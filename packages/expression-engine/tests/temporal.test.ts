// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Temporal canonicalization tests (ADR-0122, Phase B).
 *
 * The engine's canonical temporal unit is UTC milliseconds. `date` field values
 * arrive as ISO strings and MUST be canonicalized to a numeric epoch at the
 * ExecutionContext boundary so arithmetic (`end_date - start_date`) yields a
 * correct millisecond delta instead of `NaN`.
 */

import { hasKey } from '@zarel-ai/core';
import {
    dateToEpoch,
    canonicalizeTemporalFields,
} from '../src/temporal';

describe('temporal primitive (ADR-0122 Phase B)', () => {
    describe('dateToEpoch', () => {
        it('parses an ISO date string to UTC milliseconds', () => {
            expect(dateToEpoch('2026-01-01T00:00:00.000Z')).toBe(Date.parse('2026-01-01T00:00:00.000Z'));
            expect(dateToEpoch('2026-01-03')).toBe(Date.parse('2026-01-03'));
        });

        it('yields the correct millisecond delta between two dates', () => {
            const start = dateToEpoch('2026-01-01T00:00:00.000Z') as number;
            const end = dateToEpoch('2026-01-03T00:00:00.000Z') as number;
            expect(end - start).toBe(2 * 24 * 60 * 60 * 1000); // 172800000
        });

        it('passes a numeric epoch through unchanged (idempotent)', () => {
            expect(dateToEpoch(172800000)).toBe(172800000);
            expect(dateToEpoch(0)).toBe(0);
        });

        it('converts a Date object via getTime()', () => {
            const d = new Date('2026-06-15T12:00:00.000Z');
            expect(dateToEpoch(d)).toBe(d.getTime());
        });

        it('is null-safe and fail-closed: null/undefined/empty/garbage → null (never NaN)', () => {
            expect(dateToEpoch(null)).toBeNull();
            expect(dateToEpoch(undefined)).toBeNull();
            expect(dateToEpoch('')).toBeNull();
            expect(dateToEpoch('not-a-date')).toBeNull();
            expect(dateToEpoch(NaN)).toBeNull();
            expect(dateToEpoch({})).toBeNull();
            expect(dateToEpoch(true)).toBeNull();
        });
    });

    describe('canonicalizeTemporalFields', () => {
        it('converts only the named date fields, leaving others untouched', () => {
            const data = {
                start_date: '2026-01-01T00:00:00.000Z',
                end_date: '2026-01-03T00:00:00.000Z',
                name: 'booking',
                qty: 3,
            };
            const out = canonicalizeTemporalFields(new Set(['start_date', 'end_date']), data);
            expect(out.start_date).toBe(Date.parse('2026-01-01T00:00:00.000Z'));
            expect(out.end_date).toBe(Date.parse('2026-01-03T00:00:00.000Z'));
            expect(out.name).toBe('booking');
            expect(out.qty).toBe(3);
        });

        it('does not mutate the input (returns a shallow copy)', () => {
            const data = { start_date: '2026-01-01T00:00:00.000Z' };
            const out = canonicalizeTemporalFields(new Set(['start_date']), data);
            expect(data.start_date).toBe('2026-01-01T00:00:00.000Z'); // original untouched
            expect(out.start_date).toBe(Date.parse('2026-01-01T00:00:00.000Z'));
            expect(out).not.toBe(data);
        });

        it('is a no-op when the date-field set is empty', () => {
            const data = { a: '2026-01-01', b: 2 };
            const out = canonicalizeTemporalFields(new Set(), data);
            expect(out).toEqual(data);
        });

        it('handles missing and null date values safely', () => {
            const data = { start_date: null, name: 'x' } as Record<string, unknown>;
            const out = canonicalizeTemporalFields(new Set(['start_date', 'end_date']), data);
            expect(out.start_date).toBeNull(); // null stays null
            expect(hasKey(out, 'end_date')).toBe(false); // absent key not introduced
        });
    });

    // NG-001 date write-normalization (`normalizeDateForStorage`) moved into the `date` capability
    // module (ADR-0125 §D4); its detailed coverage lives in the contract field-types module tests.
});
