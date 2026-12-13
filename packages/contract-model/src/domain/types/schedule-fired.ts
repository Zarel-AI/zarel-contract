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
 * - `timezone` — the effective zone (the schedule's own, else the contract's root);
 * - `missed` — how many slots fell due while nothing could fire them, and were not fired.
 */
export const SCHEDULE_FIRED_PAYLOAD_KEYS = ['schedule', 'slot', 'slot_local', 'timezone', 'missed'] as const;

export interface ScheduleFiredPayload {
    readonly schedule: string;
    readonly slot: string;
    readonly slot_local: string;
    readonly timezone: string;
    readonly missed: number;
}
