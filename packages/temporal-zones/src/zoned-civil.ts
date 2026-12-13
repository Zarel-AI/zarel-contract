// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The two zoned operations a cadence needs: an instant's civil date and minute in a zone, and
 * a civil wall-clock's instant in a zone. Kept here because this package confines the IANA database;
 * the cadence itself — which days and minutes a cron fires — is the caller's, and zone-free.
 *
 * DST, for a CADENCE rather than a typed literal: a wall-clock in a spring-forward GAP resolves to
 * the same offset past the gap (02:30 in a 02:00→03:00 gap is 03:30), and one in a fall-back OVERLAP
 * resolves to the EARLIER instant, so each wall-clock slot fires once. That is Temporal's
 * `compatible` disambiguation and RFC 5545's rule. It differs on purpose from
 * {@link createZoneResolver}'s, which refuses a gap: a literal naming a time that does not exist is
 * an author's mistake, while a daily 02:30 schedule on a spring-forward night is not.
 */
import { Temporal } from '@js-temporal/polyfill';

/** A civil date and minute, as a zone's wall clock shows an instant. `weekday` 0 is Sunday. */
export interface CivilMinute {
    readonly year: number;
    readonly month: number;
    readonly day: number;
    readonly weekday: number;
    readonly minuteOfDay: number;
}

/** The zoned operations, as a value a caller is handed rather than a module it imports. */
export interface ZonedCivil {
    civilOf(epochMs: number, zone: string): CivilMinute;
    instantOf(date: { readonly year: number; readonly month: number; readonly day: number }, minuteOfDay: number, zone: string): number;
}

export const zonedCivil: ZonedCivil = {
    civilOf(epochMs, zone) {
        const zdt = Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(zone);
        return {
            year: zdt.year,
            month: zdt.month,
            day: zdt.day,
            // Temporal counts Monday 1 … Sunday 7; cron counts Sunday 0 … Saturday 6.
            weekday: zdt.dayOfWeek % 7,
            minuteOfDay: zdt.hour * 60 + zdt.minute,
        };
    },
    instantOf(date, minuteOfDay, zone) {
        const wallClock = Temporal.PlainDateTime.from({
            year: date.year,
            month: date.month,
            day: date.day,
            hour: Math.floor(minuteOfDay / 60),
            minute: minuteOfDay % 60,
        }, { overflow: 'reject' });
        return Number(wallClock.toZonedDateTime(zone, { disambiguation: 'compatible' }).epochMilliseconds);
    },
};
