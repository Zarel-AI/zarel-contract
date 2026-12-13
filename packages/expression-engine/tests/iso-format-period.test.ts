// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-B QI-003 — the strict `period` recognizer, disjoint from the date/datetime/time recognizers
 * (ADR-0122 NG-B §1). A `period` is a pure-calendar ISO-8601 span (`P[n]Y[n]M[n]W[n]D`, no `T`).
 * Component validity + canonicalization is done by `Temporal.Duration` in `@zarel-ai/temporal-zones`
 * (tested there); this pins the SHAPE + mutual disjointness.
 */
import {
    STRICT_PERIOD_RE,
    STRICT_DATE_RE,
    STRICT_DATETIME_RE,
    STRICT_TIME_RE,
} from '@zarel-ai/core';

describe('NG-B STRICT_PERIOD_RE (QI-003)', () => {
    it('accepts pure-calendar spans (signed, Y/M/W/D)', () => {
        for (const s of ['P1M', 'P2W', 'P1Y6M', 'P90D', '-P1M', 'P1Y2M3W4D', 'P0D']) {
            expect(STRICT_PERIOD_RE.test(s)).toBe(true);
        }
    });

    it('rejects a time part, bare P, and non-period strings', () => {
        for (const s of ['PT3H', 'P1MT2H', 'P', '1M', 'P1X', 'P1H', 'PW', 'noon', '']) {
            expect(STRICT_PERIOD_RE.test(s)).toBe(false);
        }
    });

    it('is mutually disjoint from the date/datetime/time recognizers', () => {
        for (const s of ['P1M', 'P2W', '-P1Y']) {
            expect(STRICT_DATE_RE.test(s)).toBe(false);
            expect(STRICT_DATETIME_RE.test(s)).toBe(false);
            expect(STRICT_TIME_RE.test(s)).toBe(false);
        }
        for (const s of ['2026-01-01', '2026-03-08T09:00:00Z', '09:00:00']) {
            expect(STRICT_PERIOD_RE.test(s)).toBe(false);
        }
    });
});
