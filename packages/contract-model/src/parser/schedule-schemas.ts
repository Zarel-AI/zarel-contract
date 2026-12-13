// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `schedules:` — when something happens, rather than because something happened.
 *
 * A schedule names a cadence: a five-field cron (`../domain/cron.ts`) read in a time zone. Rules
 * react to it with `on: system.event`, `event: schedule.fired`, `schedule: <name>`. The zone is the
 * schedule's own, else the contract's `timezone:` root; with neither the document is refused, because
 * a cadence with no zone has no instants and the platform will not choose one for the tenant.
 *
 * A cron is refused when it never fires, and when two of its slots can come closer than
 * `MIN_DUE_INTERVAL_SECONDS` on the wall clock. That second refusal is feedback for the author: the
 * clock clamps again on instants when it fires, which is the guard.
 */

import { z } from 'zod';
import { MIN_DUE_INTERVAL_SECONDS, minimumCronIntervalMinutes, parseCron } from '../domain/cron.js';
import { SlugSchema } from './common.js';
import { TimezoneSchema } from './config-schemas.js';

/** The width of `contract.schedules.cron`. */
export const CRON_EXPRESSION_MAX = 120;

export const CronExpressionSchema = z.string().min(1).max(CRON_EXPRESSION_MAX).superRefine((cron, ctx) => {
    const parsed = parseCron(cron);
    if (parsed._tag === 'Err') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error });
        return;
    }
    const interval = minimumCronIntervalMinutes(parsed.value);
    if (interval === null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `'${cron}' names no day that exists, so it never fires` });
    } else if (interval * 60 < MIN_DUE_INTERVAL_SECONDS) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `'${cron}' can fire ${interval} minute(s) apart; slots must be at least ${MIN_DUE_INTERVAL_SECONDS / 60} minutes apart`,
        });
    }
});

export const ScheduleSchema = z.object({
    name: SlugSchema,
    cron: CronExpressionSchema,
    /** IANA zone; absent ⇒ the contract's `timezone:` root. */
    timezone: TimezoneSchema.optional(),
}).strict();

export type ScheduleDeclaration = z.infer<typeof ScheduleSchema>;
