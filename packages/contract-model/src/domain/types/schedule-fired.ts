// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The occurrence a schedule's slot produces, as a `system.event` rule sees it.
 *
 * Declared once because both sides read it: the publish validator refuses a rule that names
 * anything else (any other `schedule.*` is an event nothing produces, `system-event-producers.ts`),
 * and the runtime clock builds exactly this payload when a slot fires.
 */

/** The event name a `system.event` rule reacts to a schedule with. */
export const SCHEDULE_FIRED_EVENT = 'schedule.fired' as const;

/**
 * The closed payload of a `schedule.fired` occurrence — what a webhook `include` may name and a
 * condition may read:
 *
 * - `schedule` — the schedule's name (a rule scopes by the typed `schedule:` selector, never by
 *   comparing this, so a condition may not read it);
 * - `slot` — the instant the slot fired for, ISO-8601 UTC;
 * - `slot_local` — that instant's wall-clock in the effective zone;
 * - `slot_date` — the calendar date of `slot_local`, and `slot_day` its day of the month, a number;
 * - `timezone` — the effective zone (the schedule's own, else the contract's root);
 * - `missed` — how many slots fell due while nothing could fire them, and were not fired.
 */
export const SCHEDULE_FIRED_PAYLOAD_KEYS = ['schedule', 'slot', 'slot_local', 'slot_date', 'slot_day', 'timezone', 'missed'] as const;

export interface ScheduleFiredPayload {
    readonly schedule: string;
    readonly slot: string;
    readonly slot_local: string;
    readonly slot_date: string;
    readonly slot_day: number;
    readonly timezone: string;
    readonly missed: number;
}

/** The payload of one slot. `slot_date` and `slot_day` are read off its wall clock here, so whoever holds a slot tells the same ones. */
export function scheduleFiredPayload(fired: Omit<ScheduleFiredPayload, 'slot_date' | 'slot_day'>): ScheduleFiredPayload {
    const slot_date = fired.slot_local.slice(0, 10);
    return {
        schedule: fired.schedule, slot: fired.slot, slot_local: fired.slot_local, slot_date, slot_day: Number(slot_date.slice(8, 10)),
        timezone: fired.timezone, missed: fired.missed,
    };
}
