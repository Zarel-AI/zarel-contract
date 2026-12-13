// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/** Where a calendar period began, on the tenant's wall clock. */
import { calendarPeriodStart } from '../src/index';

const at = (s: string): number => Date.parse(s);

describe('calendarPeriodStart', () => {
    it('a day begins at local midnight, not UTC midnight', () => {
        // 2026-12-09T02:00Z is still 2026-12-08 21:00 in Bogotá (UTC-5).
        expect(calendarPeriodStart(at('2026-12-09T02:00:00Z'), 'day', 'America/Bogota')).toBe(at('2026-12-08T05:00:00Z'));
        expect(calendarPeriodStart(at('2026-12-09T02:00:00Z'), 'day', 'UTC')).toBe(at('2026-12-09T00:00:00Z'));
    });

    it('a week begins on the ISO Monday, a Sunday belonging to the week that ends on it', () => {
        expect(calendarPeriodStart(at('2026-12-09T15:00:00Z'), 'week', 'UTC')).toBe(at('2026-12-07T00:00:00Z'));
        expect(calendarPeriodStart(at('2026-12-07T00:00:00Z'), 'week', 'UTC')).toBe(at('2026-12-07T00:00:00Z'));
        expect(calendarPeriodStart(at('2026-12-13T23:59:59Z'), 'week', 'UTC')).toBe(at('2026-12-07T00:00:00Z'));
        expect(calendarPeriodStart(at('2026-12-14T00:00:00Z'), 'week', 'UTC')).toBe(at('2026-12-14T00:00:00Z'));
    });

    it('a week crosses a month and a year boundary', () => {
        expect(calendarPeriodStart(at('2027-01-02T12:00:00Z'), 'week', 'UTC')).toBe(at('2026-12-28T00:00:00Z'));
    });

    it('a month begins on its first local day', () => {
        expect(calendarPeriodStart(at('2026-12-31T23:00:00Z'), 'month', 'UTC')).toBe(at('2026-12-01T00:00:00Z'));
        // 2027-01-01T03:00Z is still 2026-12-31 in Bogotá: December.
        expect(calendarPeriodStart(at('2027-01-01T03:00:00Z'), 'month', 'America/Bogota')).toBe(at('2026-12-01T05:00:00Z'));
    });

    it('a period across a DST change still begins at local midnight', () => {
        // US spring forward 2026-03-08: the week of Monday 2026-03-02 began in EST (UTC-5).
        expect(calendarPeriodStart(at('2026-03-09T12:00:00Z'), 'week', 'America/New_York')).toBe(at('2026-03-09T04:00:00Z'));
        expect(calendarPeriodStart(at('2026-03-08T12:00:00Z'), 'week', 'America/New_York')).toBe(at('2026-03-02T05:00:00Z'));
    });

    it('fails closed without a zone or with an invalid one', () => {
        expect(calendarPeriodStart(at('2026-12-09T00:00:00Z'), 'day', null)).toBeNull();
        expect(calendarPeriodStart(at('2026-12-09T00:00:00Z'), 'day', 'Not/AZone')).toBeNull();
    });
});
