// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `period` — a pure-calendar ISO-8601 span `P[n]Y[n]M[n]W[n]D`, no time part.
 * Self-contained capability module: validation, MCP Zod, constraints, and
 * `calendar-span` temporal classification. A calendar span has NO total order → NOT SQL-comparable
 * and no ordered bounds (its constraints are `unique` + composition only). Its write
 * canonicalization (`normalizePeriodForStorage`, full `Temporal.Duration` round-trip) stays at the
 * write boundary — it needs a `Temporal` polyfill (L1), so it is NOT a pure L0
 * capability; the boundary dispatches on this module's `calendar-span` dimension.
 */
import { z } from 'zod';
import { STRICT_PERIOD_RE } from '@zarel-ai/core';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { BaseConstraintsSchema } from '../constraint-schemas.js';

const period = {
    meta: meta('period'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'string') {
                return makeError(view.name, 'type', 'string', typeof value);
            }
            // A pure-calendar span — the regex forbids a `T` time part (a time span is
            // `duration`) and requires ≥1 component. The write seam canonicalizes (temporal-zones).
            if (!STRICT_PERIOD_RE.test(value.trim())) {
                return makeError(view.name, 'format', 'calendar period (P[n]Y[n]M[n]W[n]D, no time part)', value);
            }
            return null;
        },
    },

    // String-backed calendar span (P1M); the write boundary validates + canonicalizes.
    ZodProducing: { zodSchema: (): z.ZodString => z.string() },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => BaseConstraintsSchema },

    TemporalArithmetic: { dimension: 'calendar-span' },
} satisfies FieldTypeModule;

export default period;
