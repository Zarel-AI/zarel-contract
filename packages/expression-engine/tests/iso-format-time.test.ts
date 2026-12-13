// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-D QI-003 — the strict `time` recognizer + canonical write-normalizer, single-source
 * and DISJOINT from the date/datetime recognizers (ADR-0122 NG-D §1/§3).
 *
 * A `time` is a zoneless/dateless `HH:mm:ss[.fff≤3]`. Sub-millisecond is rejected
 * (fail-loud, not truncated). Storage is normalized to one canonical form per clock
 * time so lexicographic order = chronological order and text equality = clock equality.
 */
import {
    STRICT_TIME_RE,
    STRICT_DATE_RE,
    STRICT_DATETIME_RE,
    isValidTimeOfDay,
    timeToMsOfDay,
    msOfDayToTimeString,
    timeToMs,
} from '@zarel-ai/core';

const matchesTime = (s: string): boolean => {
    const m = STRICT_TIME_RE.exec(s);
    return !!m && isValidTimeOfDay(Number(m[1]), Number(m[2]), Number(m[3]));
};

describe('NG-D strict time recognizer (QI-003)', () => {
    it('accepts strict, in-range times (incl. ms precision + midnight)', () => {
        for (const s of ['09:00:00', '00:00:00', '23:59:59', '23:59:59.999', '14:15:30.5', '14:15:30.05']) {
            expect(matchesTime(s)).toBe(true);
        }
    });

    it('rejects unpadded, out-of-range, leap-second, sub-ms, and non-time strings', () => {
        for (const s of ['9:0:0', '9:00:00', '24:00:00', '12:60:00', '12:00:60', '12:00:00.1234', '9am', 'noon', '', '12:00']) {
            expect(matchesTime(s)).toBe(false);
        }
    });

    it('is disjoint from the date/datetime recognizers (a bare time is never a date/datetime)', () => {
        for (const s of ['09:00:00', '23:59:59.999', '00:00:00']) {
            expect(STRICT_DATE_RE.test(s)).toBe(false);
            expect(STRICT_DATETIME_RE.test(s)).toBe(false);
        }
    });

    it('the time recognizer rejects every date/datetime string (mutual disjointness)', () => {
        for (const s of ['2026-01-01', '2026-03-08T09:00:00', '2026-03-08T09:00:00Z', '2026-11-05T09:00:00[America/New_York]']) {
            expect(STRICT_TIME_RE.test(s)).toBe(false);
        }
    });
});

describe('NG-D time canonical unit + normalization (QI-003)', () => {
    it('timeToMsOfDay ⇄ msOfDayToTimeString round-trips the canonical forms', () => {
        expect(timeToMsOfDay(9, 0, 0, '')).toBe(32_400_000);
        expect(timeToMsOfDay(23, 59, 59, '.999')).toBe(86_399_999);
        expect(timeToMsOfDay(0, 0, 0, '.05')).toBe(50);
        expect(msOfDayToTimeString(32_400_000)).toBe('09:00:00');
        expect(msOfDayToTimeString(86_399_999)).toBe('23:59:59.999');
        expect(msOfDayToTimeString(50)).toBe('00:00:00.050');
    });

    it('msOfDayToTimeString rejects out-of-range / non-integer input (fail-safe null)', () => {
        for (const bad of [-1, 86_400_000, 1.5, NaN, Infinity, '0' as unknown]) {
            expect(msOfDayToTimeString(bad as number)).toBeNull();
        }
    });



    it('timeToMs canonicalizes a time string to ms-of-day (eval boundary), null-safe', () => {
        expect(timeToMs('17:00:00')).toBe(61_200_000);
        expect(timeToMs('09:00:00')).toBe(32_400_000);
        expect(timeToMs('bad')).toBeNull();
        expect(timeToMs(null)).toBeNull();
    });
});
