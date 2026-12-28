// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The ISO format primitives every date, time and period of a contract is recognized with. They
 * refuse what `Date.parse` would accept or roll over, and answer `null`, never `NaN`.
 */

import {
    epochToDateString,
    isValidCalendarDate,
    isValidTimeOfDay,
    msOfDayToTimeString,
    parseWallClockParts,
    timeToMs,
} from '../src/iso-format';

describe('a calendar date', () => {
    it.each([
        [2024, 2, 29, true],
        [2026, 2, 29, false],
        [2000, 2, 29, true],
        [1900, 2, 29, false],
        [2026, 2, 30, false],
        [2026, 4, 31, false],
        [2026, 13, 1, false],
        [2026, 0, 1, false],
        [2026, 1, 0, false],
        [99, 12, 31, true],
    ])('%i-%i-%i is valid: %s', (year, month, day, valid) => {
        expect(isValidCalendarDate(year, month, day)).toBe(valid);
    });
});

describe('a time of day', () => {
    it.each([
        ['00:00:00', 0],
        ['09:30:00', 34_200_000],
        ['23:59:59.999', 86_399_999],
        ['00:00:00.5', 500],
        ['00:00:00.05', 50],
    ])('reads %s as %i ms', (text, ms) => {
        expect(timeToMs(text)).toBe(ms);
    });

    it.each(['24:00:00', '09:60:00', '09:00:60', '9:00:00', '09:00', '09:00:00.1234', '09:00:00Z', '', null, undefined, 900])(
        'refuses %p',
        (value) => {
            expect(timeToMs(value)).toBeNull();
        },
    );

    it('holds each component to its range', () => {
        expect(isValidTimeOfDay(23, 59, 59)).toBe(true);
        expect(isValidTimeOfDay(-1, 0, 0)).toBe(false);
        expect(isValidTimeOfDay(0, -1, 0)).toBe(false);
        expect(isValidTimeOfDay(0, 0, -1)).toBe(false);
    });

    it('is written back with a fraction only where it has one', () => {
        expect(msOfDayToTimeString(34_200_000)).toBe('09:30:00');
        expect(msOfDayToTimeString(50)).toBe('00:00:00.050');
        expect(msOfDayToTimeString(86_399_999)).toBe('23:59:59.999');
    });

    it.each([-1, 86_400_000, 1.5, Number.NaN, '0', null])('writes nothing for %p', (value) => {
        expect(msOfDayToTimeString(value)).toBeNull();
    });
});

describe('the wall clock of a datetime', () => {
    it('is the face value, whatever offset or zone follows it', () => {
        const nine = { year: 2026, month: 11, day: 5, hour: 9, minute: 0, second: 0 };
        expect(parseWallClockParts('2026-11-05T09:00:00')).toEqual({ ...nine, ms: 0 });
        expect(parseWallClockParts('2026-11-05T09:00:00.5-04:00[America/New_York]')).toEqual({ ...nine, ms: 500 });
    });

    it.each(['2026-11-05', '05/11/2026 09:00', '', null, 5])('is nothing for %p', (value) => {
        expect(parseWallClockParts(value)).toBeNull();
    });
});

describe('epochToDateString', () => {
    it('writes the calendar day of an epoch', () => {
        expect(epochToDateString(0)).toBe('1970-01-01');
        expect(epochToDateString(Date.UTC(2024, 1, 29))).toBe('2024-02-29');
    });

    it('writes a day before 1970', () => {
        expect(epochToDateString(-86_400_000)).toBe('1969-12-31');
    });

    it('writes the UTC day of an instant that is not midnight', () => {
        expect(epochToDateString(Date.UTC(2024, 5, 15, 23, 59, 59, 999))).toBe('2024-06-15');
        expect(epochToDateString(Date.UTC(2024, 5, 15, 12, 30))).toBe('2024-06-15');
    });

    it('writes the first and the last year it can, and nothing for the years just outside', () => {
        expect(epochToDateString(-62_167_219_200_000)).toBe('0000-01-01');
        expect(epochToDateString(-62_167_219_200_001)).toBeNull();
        expect(epochToDateString(253_402_300_799_999)).toBe('9999-12-31');
        expect(epochToDateString(253_402_300_800_000)).toBeNull();
    });

    it.each([Number.NaN, Infinity, -Infinity, '0', null, undefined, {}])('writes nothing for %p', (value) => {
        expect(epochToDateString(value)).toBeNull();
    });

    it.each([8_640_000_000_000_001, -8_640_000_000_000_001])('writes nothing for %p, an epoch no Date holds', (value) => {
        expect(epochToDateString(value)).toBeNull();
    });
});
