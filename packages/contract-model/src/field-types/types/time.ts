// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `time` — a zoneless time-of-day `HH:mm:ss[.fff≤3]`. Self-contained capability
 * module: validation, MCP Zod, ordered constraints, and list-filter comparison by
 * CANONICAL TEXT (a time-of-day is not an instant; its write-canonical fixed-width form orders
 * lexicographically = chronologically, so a plain text compare needs no cast).
 *
 * OWNS the pure `time` write-normalizer: `normalizeTimeForStorage` —
 * canonicalizes fractional width to one form per clock time, via the shared L0 `timeToMs` +
 * `msOfDayToTimeString` (one time parser across the engine and this module).
 */
import { z } from 'zod';
import { STRICT_TIME_RE, isValidTimeOfDay, timeToMs, msOfDayToTimeString } from '@zarel-ai/core';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { checkTimeConstraints } from '../constraint-checks.js';
import { TimeConstraintsSchema } from '../constraint-schemas.js';

/**
 * Write-normalizer: an author `time` string → its single canonical form (`HH:mm:ss` when the
 * fraction is zero, else `HH:mm:ss.fff`), or `null` if not a valid time-of-day. Round-trips through
 * the canonical unit (`timeToMs` → `msOfDayToTimeString`) so one clock time has one stored text
 * (text order = chronological, text equality = clock equality). Idempotent, presentation-only.
 */
function normalizeTimeForStorage(value: unknown): string | null {
    const ms = timeToMs(value);
    return ms === null ? null : msOfDayToTimeString(ms);
}

const time = {
    meta: meta('time'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'string') {
                return makeError(view.name, 'type', 'string', typeof value);
            }
            // Syntactic + range check; the write seam canonicalizes fractional width.
            const m = STRICT_TIME_RE.exec(value.trim());
            if (!m || !isValidTimeOfDay(Number(m[1]), Number(m[2]), Number(m[3]))) {
                return makeError(view.name, 'format', 'time-of-day (HH:mm:ss[.fff])', value);
            }
            return null;
        },
    },

    // String-backed like date/datetime; the write boundary validates the HH:mm:ss[.fff] form.
    ZodProducing: { zodSchema: (): z.ZodString => z.string() },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => TimeConstraintsSchema },

    // Ordered time-of-day bounds, compared by milliseconds-of-day so fractional
    // spelling does not decide the outcome, with an unparseable BOUND failing loud.
    ConstraintValidatable: {
        validateConstraints: (view, value): FieldValidationError[] => checkTimeConstraints(view.name, value, view.constraints ?? {}),
    },

    // Canonical text (no cast). The caller literal is canonicalized to the same fixed-width
    // form as stored, so `time = '09:00:00.5'` matches the stored `09:00:00.500`.
    SqlComparable: {
        compareAs: 'text',
        storedForm: 'text',
        normalizeLiteral: normalizeTimeForStorage,
    },

    TemporalArithmetic: { dimension: 'time-of-day' },
} satisfies FieldTypeModule;

export default time;
