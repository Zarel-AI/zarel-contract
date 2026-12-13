// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The cron grammar a contract's `schedules:` accepts, and the one reader of it.
 *
 * Five fields — minute, hour, day-of-month, month, day-of-week — each `*`, a number, a range `a-b`,
 * a list `a,b`, or a step `*\/n` or `a-b/n`. Nothing else: no seconds field, no `@` macros, no
 * `L`/`W`/`#`, no month or weekday names, and Sunday is `0` only (never `7`), so one cadence has one
 * spelling.
 *
 * Day-of-month and day-of-week combine as Vixie cron combines them, because that is the rule people
 * get wrong: a field is UNRESTRICTED when it starts with `*` (so `*` and `*\/2` both are), and when
 * BOTH day fields are restricted a day fires if EITHER matches; otherwise it must match both.
 *
 * The grammar is zone-free. Which instant a slot is in a time zone, across daylight-saving changes,
 * is the runtime's to resolve; nothing here reads a clock or a zone.
 */

import { ok, err, type Result } from '@zarel-ai/core';

/**
 * The floor for every interval the platform's clock honours: the gap between two slots of one
 * schedule, and an approval transition's reminder cadence. A fail-closed clamp, so it lives in code and no
 * contract can lower it. The one declaration; readers import it.
 */
export const MIN_DUE_INTERVAL_SECONDS = 300;

export interface CronFields {
    readonly minutes: readonly number[];
    readonly hours: readonly number[];
    readonly daysOfMonth: readonly number[];
    readonly months: readonly number[];
    /** 0 is Sunday. */
    readonly daysOfWeek: readonly number[];
    readonly dayOfMonthRestricted: boolean;
    readonly dayOfWeekRestricted: boolean;
}

const FIELDS = [
    { name: 'minute', min: 0, max: 59 },
    { name: 'hour', min: 0, max: 23 },
    { name: 'day-of-month', min: 1, max: 31 },
    { name: 'month', min: 1, max: 12 },
    { name: 'day-of-week', min: 0, max: 6 },
] as const;

const NUMBER = /^\d+$/;

function parseField(text: string, field: typeof FIELDS[number]): Result<number[], string> {
    const values = new Set<number>();
    for (const element of text.split(',')) {
        const [range, stepText, ...rest] = element.split('/');
        if (range === undefined || rest.length > 0 || range === '') {
            return err(`${field.name}: '${element}' is not a value, a range, a list or a step`);
        }
        let step = 1;
        if (stepText !== undefined) {
            if (!NUMBER.test(stepText) || Number(stepText) < 1) {
                return err(`${field.name}: the step in '${element}' must be a whole number of at least 1`);
            }
            step = Number(stepText);
        }
        let from: number;
        let to: number;
        if (range === '*') {
            from = field.min;
            to = field.max;
        } else {
            const bounds = range.split('-');
            if (bounds.length > 2 || !bounds.every((b) => NUMBER.test(b))) {
                return err(`${field.name}: '${element}' is not a value, a range, a list or a step`);
            }
            from = Number(bounds[0]);
            to = bounds.length === 2 ? Number(bounds[1]) : from;
            if (stepText !== undefined && bounds.length === 1) {
                return err(`${field.name}: a step needs a range or '*', as in '*/${step}' or '${from}-${field.max}/${step}'`);
            }
            if (from < field.min || to > field.max) {
                return err(`${field.name}: '${element}' is outside ${field.min}-${field.max}`);
            }
            if (from > to) {
                return err(`${field.name}: the range '${range}' runs backwards`);
            }
        }
        for (let v = from; v <= to; v += step) values.add(v);
    }
    return ok([...values].sort((a, b) => a - b));
}

type FiveFields<T> = readonly [T, T, T, T, T];

function fiveFields(parts: readonly string[]): FiveFields<string> | null {
    const [minute, hour, dayOfMonth, month, dayOfWeek, ...rest] = parts;
    if (minute === undefined || hour === undefined || dayOfMonth === undefined || month === undefined
        || dayOfWeek === undefined || rest.length > 0) return null;
    return [minute, hour, dayOfMonth, month, dayOfWeek];
}

/** Read a cron expression, or say which field is wrong and why. */
export function parseCron(expression: string): Result<CronFields, string> {
    const parts = expression.trim().split(/\s+/);
    const text = fiveFields(parts);
    if (text === null) {
        return err(`a cron expression has 5 fields (minute hour day-of-month month day-of-week), not ${parts.length}`);
    }
    const minutes = parseField(text[0], FIELDS[0]);
    if (minutes._tag === 'Err') return minutes;
    const hours = parseField(text[1], FIELDS[1]);
    if (hours._tag === 'Err') return hours;
    const daysOfMonth = parseField(text[2], FIELDS[2]);
    if (daysOfMonth._tag === 'Err') return daysOfMonth;
    const months = parseField(text[3], FIELDS[3]);
    if (months._tag === 'Err') return months;
    const daysOfWeek = parseField(text[4], FIELDS[4]);
    if (daysOfWeek._tag === 'Err') return daysOfWeek;
    return ok({
        minutes: minutes.value,
        hours: hours.value,
        daysOfMonth: daysOfMonth.value,
        months: months.value,
        daysOfWeek: daysOfWeek.value,
        dayOfMonthRestricted: !text[2].startsWith('*'),
        dayOfWeekRestricted: !text[4].startsWith('*'),
    });
}

/** Whether the cron fires on a calendar day (month 1-12, weekday 0-6 with 0 Sunday). */
export function cronFiresOnDay(fields: CronFields, month: number, day: number, weekday: number): boolean {
    if (!fields.months.includes(month)) return false;
    const byDayOfMonth = fields.daysOfMonth.includes(day);
    const byDayOfWeek = fields.daysOfWeek.includes(weekday);
    return fields.dayOfMonthRestricted && fields.dayOfWeekRestricted
        ? byDayOfMonth || byDayOfWeek
        : byDayOfMonth && byDayOfWeek;
}

/** The wall-clock minutes of a day on which the cron fires, ascending. */
export function cronMinutesOfDay(fields: CronFields): number[] {
    return fields.hours.flatMap((h) => fields.minutes.map((m) => h * 60 + m));
}

/** Days in one Gregorian cycle. It is a multiple of 7, so weekdays repeat with it too. */
const GREGORIAN_CYCLE_DAYS = 146_097;
const DAY_MS = 86_400_000;

/**
 * The smallest wall-clock gap, in minutes, between two consecutive slots of the cron, over a whole
 * Gregorian cycle of month lengths and weekdays; `null` when the cron never fires at all (`0 0 30 2
 * *`). Wall-clock, not instants: a daylight-saving gap can bring two fired instants closer than
 * this, which is why the clock clamps again when it fires.
 */
export function minimumCronIntervalMinutes(fields: CronFields): number | null {
    const minutes = cronMinutesOfDay(fields);
    const first = minutes[0];
    const last = minutes[minutes.length - 1];
    if (first === undefined || last === undefined) return null;
    let intraDay = Number.POSITIVE_INFINITY;
    let earlier = first;
    for (const minute of minutes.slice(1)) {
        intraDay = Math.min(intraDay, minute - earlier);
        earlier = minute;
    }

    // No wrap from the cycle's last firing day to the next cycle's first is needed: a calendar day
    // that fires at all recurs at least 97 times in a cycle, so every gap between firing days
    // already occurs inside it.
    let previous = -1;
    let dayGap = Number.POSITIVE_INFINITY;
    const start = Date.UTC(2000, 0, 1);
    for (let d = 0; d < GREGORIAN_CYCLE_DAYS; d++) {
        const date = new Date(start + d * DAY_MS);
        if (!cronFiresOnDay(fields, date.getUTCMonth() + 1, date.getUTCDate(), date.getUTCDay())) continue;
        if (previous >= 0) dayGap = Math.min(dayGap, d - previous);
        previous = d;
    }
    if (previous < 0) return null;
    const acrossDays = dayGap * 1440 - last + first;
    return Math.min(intraDay, acrossDays);
}
