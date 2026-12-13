// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A window limit's `window:` is a fixed-length span: elapsed time ending at an instant, so
 * a year or a month — which have no fixed length — is refused, and so is a span that lasts nothing.
 */
import { fixedSpanMs, signedFixedSpanMs, STRICT_FIXED_SPAN_RE } from '../src/iso-format';

const HOUR = 3_600_000;

describe('fixedSpanMs', () => {
    it.each([
        ['PT24H', 24 * HOUR],
        ['P1D', 24 * HOUR],
        ['P1W', 7 * 24 * HOUR],
        ['P1DT12H', 36 * HOUR],
        ['PT90M', 90 * 60_000],
        ['PT30S', 30_000],
        ['P2W3DT4H5M6S', ((17 * 24 + 4) * 60 * 60 + 5 * 60 + 6) * 1000],
    ])('%s lasts %d ms', (span, ms) => {
        expect(STRICT_FIXED_SPAN_RE.test(span)).toBe(true);
        expect(fixedSpanMs(span)).toBe(ms);
    });

    it.each([
        'P1M', 'P1Y', 'P1Y2D', 'PT1.5H', '-PT1H', 'P', 'PT', 'P1DT', 'pt1h', ' PT1H', 'PT1H ', 'PT0S', 'P0D', 'P1H',
    ])('%s is not a window', (span) => {
        expect(fixedSpanMs(span)).toBeNull();
    });

    it('answers null for a value that is not a string', () => {
        expect(fixedSpanMs(86_400_000)).toBeNull();
        expect(fixedSpanMs(undefined)).toBeNull();
    });
});

describe('signedFixedSpanMs', () => {
    it.each([['-PT24H', -86_400_000], ['PT1H', 3_600_000], ['+P1D', 86_400_000], ['-P1W', -604_800_000]])('reads %s', (span, ms) => {
        expect(signedFixedSpanMs(span)).toBe(ms);
    });
    it.each(['', '-', 'PT0S', '-PT0S', 'P1M', '--PT1H', '24H', null, 5])('refuses %j', (span) => {
        expect(signedFixedSpanMs(span)).toBeNull();
    });
});
