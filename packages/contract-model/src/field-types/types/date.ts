// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `date` — a calendar day, stored as a deterministic offset-explicit ISO instant.
 * Self-contained capability module: validation, MCP Zod, constraints, list-filter
 * comparison (instant, no zone tag), and temporal classification.
 *
 * OWNS the pure `date` write-normalizer: `normalizeDateForStorage` — an
 * author `date` string → the canonical offset-explicit ISO for storage, or `null` if not a real
 * date. It reuses the shared L0 ISO recognizer + calendar check (`@zarel-ai/core/iso-format`), so
 * there is still ONE date regex + ONE calendar check across the engine and this module.
 */
import { z } from 'zod';
import { STRICT_DATE_RE, isValidCalendarDate } from '@zarel-ai/core';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { checkStringConstraints } from '../constraint-checks.js';
import { StringConstraintsSchema } from '../constraint-schemas.js';

/** The canonical UTC-midnight form `normalizeDateForStorage` emits (round-trip-stable). */
const MIDNIGHT_UTC_RE = /^\d{4}-\d{2}-\d{2}T00:00:00\.000Z$/;

/**
 * Write-normalizer: map an author-supplied `date` string to a deterministic,
 * offset-explicit ISO-8601 for storage, or `null` if it is not a real date. Accepts a bare
 * `YYYY-MM-DD` (→ `…T00:00:00.000Z`, UTC midnight) OR the canonical form this function itself
 * emits (round-trip stable); any other time-of-day is a `datetime`, rejected here. Idempotent.
 * The final validity check inlines the trivial `Date.parse` of an already-calendar-valid UTC
 * candidate (the engine keeps the `dateToEpoch` arithmetic authority).
 */
function normalizeDateForStorage(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    const datePart = STRICT_DATE_RE.test(trimmed) ? trimmed
        : MIDNIGHT_UTC_RE.test(trimmed) ? trimmed.slice(0, 10)
            : null;
    if (datePart === null) return null;
    const m = STRICT_DATE_RE.exec(datePart);
    if (!m || !isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) return null;
    const candidate = `${datePart}T00:00:00.000Z`; // UTC midnight (offset-explicit)
    return Number.isNaN(Date.parse(candidate)) ? null : candidate;
}

const date = {
    meta: meta('date'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'string') {
                return makeError(view.name, 'type', 'string', typeof value);
            }
            // Format validity is delegated to the single write-normalizer; the write pipeline
            // performs the accompanying TRANSFORM — this validator only decides accept/reject.
            if (normalizeDateForStorage(value) === null) {
                return makeError(view.name, 'format', 'ISO-8601 date', value);
            }
            return null;
        },
    },

    ZodProducing: { zodSchema: (): z.ZodString => z.string() },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => StringConstraintsSchema },

    // The author's `constraints` for the string family. A non-string value cannot
    // reach here through the write path — `validateConstraints` runs only after `Validatable`
    // passed — so the guard is honesty about the signature, not a reachable branch, and it
    // replaces the `value as string` the map-based predecessor carried.
    ConstraintValidatable: {
        validateConstraints: (view, value): FieldValidationError[] => (typeof value === 'string'
            ? checkStringConstraints(view.name, value, view.constraints ?? {})
            : []),
    },

    // An offset-explicit ISO with NO zone tag → cast directly to `::timestamptz`.
    SqlComparable: {
        compareAs: 'instant',
        storedForm: 'plain',
        normalizeLiteral: normalizeDateForStorage,
    },

    TemporalArithmetic: { dimension: 'instant' },
} satisfies FieldTypeModule;

export default date;
