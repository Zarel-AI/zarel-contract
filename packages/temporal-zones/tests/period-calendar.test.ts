// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-B QI-002 (runtime, calendar-math side) — the polyfill-confined `period` arithmetic
 * (ADR-0122 NG-B §3): wall-clock preservation across a real DST boundary (distinct from a
 * fixed-ms shift), month-end clamping, symbolic period accumulation, canonicalization, and
 * fail-closed nulls (DST gap, ambiguous subtraction).
 */
import {
    normalizePeriodForStorage,
    addPeriodToDate,
    addPeriodToDatetime,
    addPeriods,
} from '../src/index';

const iso = (s: string): number => Date.parse(s);

describe('normalizePeriodForStorage (QI-003 co-tested)', () => {
    it('canonicalizes every spelling of one span to one form; idempotent', () => {
        expect(normalizePeriodForStorage('P0Y1M0D')).toBe('P1M');
        expect(normalizePeriodForStorage('P1M')).toBe('P1M');
        expect(normalizePeriodForStorage('P2W')).toBe('P2W');
        expect(normalizePeriodForStorage('-P1M')).toBe('-P1M');
        expect(normalizePeriodForStorage('P1Y6M')).toBe('P1Y6M');
        expect(normalizePeriodForStorage(normalizePeriodForStorage('P0Y1M') as string)).toBe('P1M');
    });
    it('rejects a time component / malformed / non-string', () => {
        for (const bad of ['PT3H', 'P1MT2H', 'P', '1M', 'P1X', 'noon', '2026-01-01', null, 42]) {
            expect(normalizePeriodForStorage(bad as unknown)).toBeNull();
        }
    });
    it('canonicalizes a ZERO span to P0D, never PT0S (code-review #2)', () => {
        // Temporal's default `Duration.from('P0D').toString()` is 'PT0S' — a time-part string that
        // fails STRICT_PERIOD_RE; the canonicalizer must render zero as the valid calendar form P0D.
        for (const z of ['P0D', 'P0Y0M0D', 'P0W', 'P0Y']) {
            expect(normalizePeriodForStorage(z)).toBe('P0D');
        }
    });
});

describe('addPeriodToDate — calendar math, month-end clamp (QI-002)', () => {
    const epochOfDay = (ymd: string): number => iso(`${ymd}T00:00:00.000Z`);
    it('clamps month-end (2026-01-31 + P1M = 2026-02-28)', () => {
        expect(addPeriodToDate(epochOfDay('2026-01-31'), 'P1M', 1)).toBe(epochOfDay('2026-02-28'));
    });
    it('is leap-year correct (2028-01-31 + P1M = 2028-02-29)', () => {
        expect(addPeriodToDate(epochOfDay('2028-01-31'), 'P1M', 1)).toBe(epochOfDay('2028-02-29'));
    });
    it('adds/subtracts plain days and weeks', () => {
        expect(addPeriodToDate(epochOfDay('2026-03-01'), 'P2W', 1)).toBe(epochOfDay('2026-03-15'));
        expect(addPeriodToDate(epochOfDay('2026-03-15'), 'P1M', -1)).toBe(epochOfDay('2026-02-15'));
    });
    it('returns null for a malformed period', () => {
        expect(addPeriodToDate(epochOfDay('2026-01-01'), 'PT3H', 1)).toBeNull();
    });
});

describe('addPeriodToDatetime — wall-clock preserving across DST (QI-002 headline)', () => {
    // America/New_York spring-forward: 2026-03-08 02:00 → 03:00 (that night is 23h).
    // 2026-03-07T09:00 EST (-05:00) = 14:00Z; + P1D preserving wall-clock = 2026-03-08T09:00 EDT
    // (-04:00) = 13:00Z — i.e. the instant advanced 23h, NOT 24h.
    const start = '2026-03-07T09:00:00-05:00[America/New_York]';
    it('adding P1D across the spring-forward keeps the 09:00 wall-clock (23h instant shift)', () => {
        const result = addPeriodToDatetime(start, 'P1D', 1);
        expect(result).toBe(iso('2026-03-08T13:00:00Z')); // 09:00 EDT
        // Distinct from a fixed-ms +24h, which would land on 10:00 EDT (14:00Z).
        expect(result).not.toBe(iso('2026-03-07T14:00:00Z') + 24 * 3_600_000);
        expect(iso('2026-03-07T14:00:00Z') + 24 * 3_600_000).toBe(iso('2026-03-08T14:00:00Z'));
    });
    it('a result landing on the spring-forward GAP → null (fail-closed)', () => {
        // 2026-03-07T02:30 EST + P1D → 2026-03-08T02:30 (does not exist that day) → null.
        expect(addPeriodToDatetime('2026-03-07T02:30:00-05:00[America/New_York]', 'P1D', 1)).toBeNull();
    });
    it('works for a fixed-offset (Z) datetime too, keeping the offset', () => {
        // 2026-06-15T09:00Z + P1M = 2026-07-15T09:00Z (no DST for a fixed offset).
        expect(addPeriodToDatetime('2026-06-15T09:00:00Z', 'P1M', 1)).toBe(iso('2026-07-15T09:00:00Z'));
    });
    it('returns null for a malformed input', () => {
        expect(addPeriodToDatetime('not-a-datetime', 'P1M', 1)).toBeNull();
        expect(addPeriodToDatetime(start, 'PT3H', 1)).toBeNull();
    });
    // The anchor is read by THE parse, as it is everywhere else. `Z` with a zone names an
    // instant, and the span is added to that instant's wall-clock IN the zone — not to the UTC
    // face read as one; an offset the zone does not have there names no instant at all.
    it('reads a `Z[Zone]` anchor as the instant it names, shifting its wall-clock in the zone', () => {
        // 14:30Z on 2026-03-18 is 10:30 EDT; + P1D is 10:30 EDT on the 19th = 14:30Z.
        expect(addPeriodToDatetime('2026-03-18T14:30:00Z[America/New_York]', 'P1D', 1)).toBe(iso('2026-03-19T14:30:00Z'));
    });
    // A stored anchor whose offset its zone no longer has there is the instant that offset states
    // (19:30Z, 15:30 in New York); the span shifts that instant's New York wall-clock.
    it('reads an anchor whose offset its zone does not have there as the instant it states', () => {
        expect(addPeriodToDatetime('2026-03-18T14:30:00-05:00[America/New_York]', 'P1D', 1)).toBe(iso('2026-03-19T19:30:00Z'));
    });
});

describe('addPeriods — symbolic accumulation (QI-002)', () => {
    it('accumulates same units and keeps mixed units', () => {
        expect(addPeriods('P1M', 'P2M', 1)).toBe('P3M');
        expect(addPeriods('P1M', 'P1D', 1)).toBe('P1M1D');
        expect(addPeriods('P3M', 'P1M', -1)).toBe('P2M');
    });
    it('returns null for an ambiguous subtraction (mixed units)', () => {
        expect(addPeriods('P1M', 'P1D', -1)).toBeNull();
    });
    it('cancels to P0D (not PT0S) when the result nets to zero (code-review #4)', () => {
        expect(addPeriods('P1M', 'P1M', -1)).toBe('P0D');
        expect(addPeriods('P2W', 'P2W', -1)).toBe('P0D');
    });
    it('returns null for a malformed operand', () => {
        expect(addPeriods('PT3H', 'P1M', 1)).toBeNull();
    });
});
