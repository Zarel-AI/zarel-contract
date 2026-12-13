// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The cron grammar `schedules:` accepts (spec FR-001) and the wall-clock minimum interval publish
 * judges against the clamp (FR-002).
 */

import {
    MIN_DUE_INTERVAL_SECONDS,
    cronFiresOnDay,
    minimumCronIntervalMinutes,
    parseCron,
    type CronFields,
} from '../src/domain/cron';

function fields(expression: string): CronFields {
    const parsed = parseCron(expression);
    if (parsed._tag === 'Err') throw new Error(`expected ${expression} to parse: ${parsed.error}`);
    return parsed.value;
}

function refusal(expression: string): string {
    const parsed = parseCron(expression);
    if (parsed._tag === 'Ok') throw new Error(`expected ${expression} to be refused`);
    return parsed.error;
}

describe('parseCron — what the grammar accepts', () => {
    it('reads values, ranges, lists and steps into sorted sets', () => {
        const f = fields('0,30 9-17/4 1,15 */6 1-5');
        expect(f.minutes).toEqual([0, 30]);
        expect(f.hours).toEqual([9, 13, 17]);
        expect(f.daysOfMonth).toEqual([1, 15]);
        expect(f.months).toEqual([1, 7]);
        expect(f.daysOfWeek).toEqual([1, 2, 3, 4, 5]);
    });

    it('treats a day field that starts with * as unrestricted, a step from * included', () => {
        expect(fields('0 0 * * 1')).toMatchObject({ dayOfMonthRestricted: false, dayOfWeekRestricted: true });
        expect(fields('0 0 */2 * 1')).toMatchObject({ dayOfMonthRestricted: false, dayOfWeekRestricted: true });
        expect(fields('0 0 1 * 1')).toMatchObject({ dayOfMonthRestricted: true, dayOfWeekRestricted: true });
    });

    it('tolerates surrounding and repeated whitespace', () => {
        expect(fields('  5   4 * * *  ').minutes).toEqual([5]);
    });
});

describe('parseCron — what it refuses, and the field it names', () => {
    it.each([
        ['* * * *', /5 fields .* not 4/],
        ['* * * * * *', /5 fields .* not 6/],
        ['60 * * * *', /minute: '60' is outside 0-59/],
        ['* 24 * * *', /hour: '24' is outside 0-23/],
        ['* * 0 * *', /day-of-month: '0' is outside 1-31/],
        ['* * * 13 *', /month: '13' is outside 1-12/],
        ['* * * * 7', /day-of-week: '7' is outside 0-6/],
        ['* * * JAN *', /month: 'JAN' is not a value/],
        ['* * * * MON', /day-of-week: 'MON' is not a value/],
        ['*/0 * * * *', /minute: the step .* at least 1/],
        ['5/10 * * * *', /minute: a step needs a range or '\*'/],
        ['* 10-5 * * *', /hour: the range '10-5' runs backwards/],
        ['1,,2 * * * *', /minute: '' is not a value/],
        ['@daily', /5 fields .* not 1/],
        ['0 0 L * *', /day-of-month: 'L' is not a value/],
        ['-1 * * * *', /minute: '-1' is not a value/],
    ])('%s', (expression, message) => {
        expect(refusal(expression)).toMatch(message);
    });
});

describe('cronFiresOnDay — the two day fields combine as Vixie cron combines them', () => {
    // 2026-10-01 is a Thursday (4); 2026-10-05 a Monday (1).
    it('both restricted: either one fires the day', () => {
        const f = fields('0 0 1 * 1');
        expect(cronFiresOnDay(f, 10, 1, 4)).toBe(true);   // the 1st, a Thursday
        expect(cronFiresOnDay(f, 10, 5, 1)).toBe(true);   // a Monday, the 5th
        expect(cronFiresOnDay(f, 10, 6, 2)).toBe(false);
    });

    it('one restricted: both must match, the unrestricted one matching every day', () => {
        const f = fields('0 0 */2 * 1');
        expect(cronFiresOnDay(f, 10, 5, 1)).toBe(true);   // odd day, Monday
        expect(cronFiresOnDay(f, 10, 6, 2)).toBe(false);  // Tuesday
        expect(cronFiresOnDay(f, 10, 12, 1)).toBe(false); // Monday, even day
    });

    it('a month outside the field never fires', () => {
        expect(cronFiresOnDay(fields('0 0 * 3 *'), 10, 1, 4)).toBe(false);
    });
});

describe('minimumCronIntervalMinutes — wall-clock, over a whole Gregorian cycle', () => {
    it.each([
        ['*/5 * * * *', 5],
        ['0 2 * * *', 1440],
        // The step does not divide the hour: 0:56 is followed by 1:00.
        ['*/7 * * * *', 4],
        // The worked case of FR-002: wall-clock gaps are 57 and 63 minutes.
        ['0,57 2,4 * * *', 57],
        ['30 23 * * *', 1440],
        // Two consecutive weekdays at the ends of the day.
        ['55 23 * * 1,2', 1440],
        ['0 9 * * 1-5', 1440],
        ['0 9 * * 1', 7 * 1440],
        // Monthly on the 31st: the shortest run is Jul 31 → Aug 31 and Dec 31 → Jan 31, 31 days.
        ['0 0 31 * *', 31 * 1440],
        // Every 29 February: four years, except across a skipped century leap day.
        ['0 0 29 2 *', 1461 * 1440],
    ])('%s → %i', (expression, expected) => {
        expect(minimumCronIntervalMinutes(fields(expression))).toBe(expected);
    });

    it.each(['0 0 30 2 *', '0 0 31 4 *', '0 0 31 2,4,6,9,11 *'])('%s never fires → null', (expression) => {
        expect(minimumCronIntervalMinutes(fields(expression))).toBeNull();
    });

    it('a day-of-week match keeps a never-matching day-of-month alive (either fires)', () => {
        expect(minimumCronIntervalMinutes(fields('0 0 30 2 1'))).toBe(7 * 1440);
    });

    it('the clamp is five minutes', () => {
        expect(MIN_DUE_INTERVAL_SECONDS).toBe(300);
    });
});
