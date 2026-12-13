// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-003 QI-002/003 — the ZoneResolver resolves wall-clock↔instant with correct DST
 * behavior and the fixed disambiguation policy (gap→reject, overlap→earlier), and the
 * datetime write-normalizer is fail-closed. Verified against known America/New_York
 * 2026 transitions: spring-forward 2026-03-08 02:00→03:00 (gap), fall-back
 * 2026-11-01 02:00→01:00 (overlap).
 */
import { createZoneResolver, datetimeStringToInstant, normalizeDatetimeForStorage } from '../src/index';

const r = createZoneResolver();
const NY = 'America/New_York';

describe('ZoneResolver.isValidZone', () => {
    it('accepts a valid IANA zone and UTC', () => {
        expect(r.isValidZone(NY)).toBe(true);
        expect(r.isValidZone('UTC')).toBe(true);
        expect(r.isValidZone('Europe/Madrid')).toBe(true);
    });
    it('rejects an unknown zone', () => {
        expect(r.isValidZone('Not/AZone')).toBe(false);
        expect(r.isValidZone('Mars/Olympus')).toBe(false);
    });
});

describe('ZoneResolver.wallClockToInstant (DST-correct, QI-002)', () => {
    it('resolves the SAME wall-clock to DIFFERENT instants across the DST boundary', () => {
        // 12:00 in NY: winter is EST (-05:00) → 17:00Z; summer is EDT (-04:00) → 16:00Z.
        const winter = r.wallClockToInstant('2026-01-15T12:00:00', NY);
        const summer = r.wallClockToInstant('2026-07-15T12:00:00', NY);
        expect(winter).toBe(Date.UTC(2026, 0, 15, 17, 0, 0));
        expect(summer).toBe(Date.UTC(2026, 6, 15, 16, 0, 0));
        expect(winter).not.toBe(summer);
    });
});

describe('ZoneResolver DST disambiguation (QI-003)', () => {
    it('rejects a spring-forward GAP (wall-clock that does not exist) → null', () => {
        // 2026-03-08: 02:00 → 03:00, so 02:30 does not exist in NY.
        expect(r.wallClockToInstant('2026-03-08T02:30:00', NY)).toBeNull();
    });
    it('resolves a fall-back OVERLAP to the EARLIER instant', () => {
        // 2026-11-01: 02:00 → 01:00, so 01:30 occurs twice. Earlier = EDT (-04:00) → 05:30Z.
        expect(r.wallClockToInstant('2026-11-01T01:30:00', NY)).toBe(Date.UTC(2026, 10, 1, 5, 30, 0));
    });
    it('resolves an unambiguous wall-clock', () => {
        expect(r.wallClockToInstant('2026-06-01T09:00:00', NY)).toBe(Date.UTC(2026, 5, 1, 13, 0, 0)); // EDT -04:00
    });
    it('returns null for an invalid zone or unparseable wall-clock', () => {
        expect(r.wallClockToInstant('2026-06-01T09:00:00', 'Not/AZone')).toBeNull();
        expect(r.wallClockToInstant('nonsense', NY)).toBeNull();
        expect(r.wallClockToInstant('2026-02-30T09:00:00', NY)).toBeNull(); // calendar-invalid
    });
});

describe('ZoneResolver.instantToZoned (render)', () => {
    it('renders an instant back to wall-clock + offset in the zone', () => {
        const z = r.instantToZoned(Date.UTC(2026, 0, 15, 17, 0, 0), NY);
        expect(z.wallClock).toBe('2026-01-15T12:00:00');
        expect(z.offset).toBe('-05:00');
    });
});

describe('normalizeDatetimeForStorage (fail-closed, QI-003)', () => {
    it('stores a named-zone datetime with the RESOLVED offset embedded (SQL-comparable)', () => {
        // Nov 5 2026 is after fall-back (Nov 1) → EST -05:00.
        expect(normalizeDatetimeForStorage('2026-11-05T09:00:00[America/New_York]', null, r, 'reject'))
            .toBe('2026-11-05T09:00:00-05:00[America/New_York]');
    });
    it('stores a fixed-offset / Z instant verbatim', () => {
        expect(normalizeDatetimeForStorage('2026-03-18T14:30:00Z', null, r, 'reject')).toBe('2026-03-18T14:30:00Z');
        expect(normalizeDatetimeForStorage('2026-03-18T14:30:00-05:00', null, r, 'reject')).toBe('2026-03-18T14:30:00-05:00');
    });
    it('resolves a zoneless datetime via the tenant timezone (offset embedded)', () => {
        // Mar 8 2026 09:00 is after spring-forward (02:00→03:00) → EDT -04:00.
        expect(normalizeDatetimeForStorage('2026-03-08T09:00:00', NY, r, 'reject')).toBe('2026-03-08T09:00:00-04:00[America/New_York]');
    });
    it('rejects a zoneless datetime when no tenant timezone is set', () => {
        expect(normalizeDatetimeForStorage('2026-03-08T09:00:00', null, r, 'reject')).toBeNull();
    });
    // A value stating an offset AND a zone. On a fall-back fold the wall-clock 01:30
    // occurs twice, and the two offsets name the two instants: the write used to keep the zone and
    // drop the offset, storing the EARLIER one for both, while a filter (which casts the offset)
    // read the later — 05:30Z written, 06:30Z filtered.
    describe('a stated offset with a zone', () => {
        const FOLD = '2026-11-01T01:30:00';
        it('keeps the instant the offset picks on a fold, and stores it with that offset', () => {
            expect(normalizeDatetimeForStorage(`${FOLD}-04:00[America/New_York]`, null, r, 'reject')).toBe(`${FOLD}-04:00[America/New_York]`);
            expect(normalizeDatetimeForStorage(`${FOLD}-05:00[America/New_York]`, null, r, 'reject')).toBe(`${FOLD}-05:00[America/New_York]`);
        });
        it('refuses an offset the zone does not have at that wall-clock — a malformed value', () => {
            expect(normalizeDatetimeForStorage(`${FOLD}-03:00[America/New_York]`, null, r, 'reject')).toBeNull();
            expect(normalizeDatetimeForStorage('2026-03-18T14:30:00-05:00[America/New_York]', null, r, 'reject')).toBeNull();
        });
        // What was already written — a snapshot restored — was valid then, and the zone's rules may
        // have moved since. Its offset is the instant it recorded, the one SQL reads: kept, and the
        // value shown in the zone as it is now.
        it('under `use` (a restore), keeps the instant the offset states, shown in the zone as it is now', () => {
            expect(normalizeDatetimeForStorage('2026-03-18T14:30:00-05:00[America/New_York]', null, r, 'use'))
                .toBe('2026-03-18T15:30:00-04:00[America/New_York]');
            expect(normalizeDatetimeForStorage(`${FOLD}-05:00[America/New_York]`, null, r, 'use')).toBe(`${FOLD}-05:00[America/New_York]`);
        });
        // A STORED value is read as the instant its offset recorded — never `null` because the
        // zone no longer has that offset there, which made it a value SQL reads and the engine does not.
        it('reads a stored value whose offset its zone no longer has as the instant that offset states', () => {
            expect(datetimeStringToInstant('2026-03-18T14:30:00-05:00[America/New_York]', r)).toBe(Date.parse('2026-03-18T19:30:00Z'));
        });
        it('reads `Z` with a zone as the instant it names, shown in the zone (RFC 9557) — not 4 h off', () => {
            expect(normalizeDatetimeForStorage('2026-11-01T05:30:00Z[America/New_York]', null, r, 'reject'))
                .toBe(`${FOLD}-04:00[America/New_York]`);
        });
        it('the stored form reads back as the same instant, and is its own normal form', () => {
            for (const input of [`${FOLD}-05:00[America/New_York]`, '2026-11-01T05:30:00Z[America/New_York]', '2026-03-18T14:30:00.500-04:00[America/New_York]']) {
                const stored = normalizeDatetimeForStorage(input, null, r, 'reject') as string;
                expect(datetimeStringToInstant(stored, r)).toBe(datetimeStringToInstant(input, r));
                expect(normalizeDatetimeForStorage(stored, null, r, 'reject')).toBe(stored);
            }
        });
    });

    it('rejects a DST-gap wall-clock, an invalid zone, a date-only value, and non-strings', () => {
        expect(normalizeDatetimeForStorage('2026-03-08T02:30:00[America/New_York]', null, r, 'reject')).toBeNull(); // gap
        expect(normalizeDatetimeForStorage('2026-03-08T09:00:00[Not/AZone]', null, r, 'reject')).toBeNull();
        expect(normalizeDatetimeForStorage('2026-03-08', NY, r, 'reject')).toBeNull(); // date-only
        expect(normalizeDatetimeForStorage(42, NY, r, 'reject')).toBeNull();
    });
});
