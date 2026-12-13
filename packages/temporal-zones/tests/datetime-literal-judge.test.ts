// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The judge the publish path and the offline validator inject: a contract's datetime
 * literal names an instant only as a written record value would, under `reject`. Its zone must exist
 * and have the offset it states at that wall-clock; `Z` with a zone names the instant outright.
 */
import { datetimeLiteralNamesAnInstant } from '../src/index';

describe('datetimeLiteralNamesAnInstant', () => {
    it.each([
        ['an offset its zone has there', '2026-03-18T14:30:00-04:00[America/New_York]', true],
        ['either offset on a fold, each naming its instant', '2026-11-01T01:30:00-05:00[America/New_York]', true],
        ['`Z` with a zone', '2026-03-18T14:30:00Z[America/New_York]', true],
        ['a zone alone', '2026-03-18T14:30:00[America/New_York]', true],
        ['an offset alone', '2026-03-18T14:30:00-05:00', true],
        ['an offset its zone does not have there', '2026-03-18T14:30:00-05:00[America/New_York]', false],
        ['a zone that does not exist', '2026-03-18T14:30:00[Not/AZone]', false],
        ['a wall-clock in a DST gap', '2026-03-08T02:30:00[America/New_York]', false],
    ])('%s → %s', (_case, text, names) => {
        expect(datetimeLiteralNamesAnInstant(text)).toBe(names);
    });
});
