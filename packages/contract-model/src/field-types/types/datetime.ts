// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `datetime` — an RFC-9557 instant with a time-of-day and optional zone.
 * Self-contained capability module: validation, MCP Zod, constraints, list-filter
 * comparison (instant, zone-stripped), temporal classification, and instant-keyed uniqueness.
 */
import { z } from 'zod';
import { STRICT_DATETIME_RE, storedDatetimeToInstant } from '@zarel-ai/core';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { checkStringConstraints } from '../constraint-checks.js';
import { StringConstraintsSchema } from '../constraint-schemas.js';

const datetime = {
    meta: meta('datetime'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'string') {
                return makeError(view.name, 'type', 'string', typeof value);
            }
            // Syntactic check only (a strict RFC-9557 datetime). Zone validity, DST-gap
            // rejection, and zoneless→tenant-TZ resolution happen at the write seam
            // (`normalizeDatetimeForStorage` with the injected ZoneResolver).
            if (!STRICT_DATETIME_RE.test(value.trim())) {
                return makeError(view.name, 'format', 'ISO-8601 datetime (with time)', value);
            }
            return null;
        },
    },

    // String-backed like date; the write boundary validates the RFC-9557 form.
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

    // Stored `wallClock±oo:oo[Zone]` → compared by INSTANT (strip the `[Zone]` tag,
    // cast to `::timestamptz`). A caller literal is self-resolved to an offset-explicit instant
    // by the shared `storedDatetimeToInstant` (no zone resolver here → a zoneless / named-zone-only
    // literal → null → no-match; fail-closed).
    SqlComparable: {
        compareAs: 'instant',
        storedForm: 'zoned',
        normalizeLiteral: (value): string | null => storedDatetimeToInstant(value),
    },

    TemporalArithmetic: { dimension: 'instant' },
} satisfies FieldTypeModule;

export default datetime;
