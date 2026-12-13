// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `storedDatetimeToInstant` (NG-E/F7) — the single source for deriving a
 * SQL-comparable instant from a STORED offset-explicit `datetime`. Shared by the
 * list/filter SQL and the uniqueness pre-check, so both derive the instant identically.
 */
import { storedDatetimeToInstant } from '../src/stored-datetime';

describe('storedDatetimeToInstant', () => {
    it('strips the [Zone] tag, keeping the offset-explicit remainder', () => {
        expect(storedDatetimeToInstant('2026-03-08T16:00:00+09:00[Asia/Tokyo]')).toBe(
            '2026-03-08T16:00:00+09:00',
        );
        expect(storedDatetimeToInstant('2026-03-08T01:30:00-05:00[America/New_York]')).toBe(
            '2026-03-08T01:30:00-05:00',
        );
    });

    it('accepts a verbatim Z instant unchanged', () => {
        expect(storedDatetimeToInstant('2026-03-08T07:00:00Z')).toBe('2026-03-08T07:00:00Z');
    });

    it('accepts a fixed-offset instant (no zone tag) unchanged', () => {
        expect(storedDatetimeToInstant('2026-03-08T12:00:00+09:00')).toBe('2026-03-08T12:00:00+09:00');
    });

    it('accepts fractional seconds', () => {
        expect(storedDatetimeToInstant('2026-03-08T07:00:00.123Z')).toBe('2026-03-08T07:00:00.123Z');
    });

    it('two same-instant spellings both parse (their instants are equal)', () => {
        const a = storedDatetimeToInstant('2026-03-08T16:00:00+09:00[Asia/Tokyo]')!;
        const b = storedDatetimeToInstant('2026-03-08T07:00:00Z')!;
        expect(Date.parse(a)).toBe(Date.parse(b));
    });

    it('rejects a zoneless value (no offset) → null (fail-closed)', () => {
        expect(storedDatetimeToInstant('2026-03-08T09:00:00')).toBeNull();
    });

    it('rejects a named-zone-only value (no explicit offset) → null', () => {
        expect(storedDatetimeToInstant('2026-11-05T09:00:00[America/New_York]')).toBeNull();
    });

    it('rejects a bare calendar date, garbage, and non-strings → null', () => {
        expect(storedDatetimeToInstant('2026-03-08')).toBeNull();
        expect(storedDatetimeToInstant('not-a-datetime')).toBeNull();
        expect(storedDatetimeToInstant(1739000000000 as unknown)).toBeNull();
        expect(storedDatetimeToInstant(null)).toBeNull();
        expect(storedDatetimeToInstant(undefined)).toBeNull();
    });
});
