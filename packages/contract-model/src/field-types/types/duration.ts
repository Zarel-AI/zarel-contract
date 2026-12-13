// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `duration` — a fixed-ms elapsed time span, number-backed (milliseconds).
 * Self-contained capability module: validation, MCP Zod (numeric bounds), constraints,
 * and `span` temporal classification. Number-backed → NOT SQL-comparable as a temporal (it uses
 * native JSONB numeric comparison, not the instant/text temporal path) and NOT calendar-shifted.
 */
import type { ZodTypeAny } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { normalizeNumericLiteral } from '../numeric-literal.js';
import { checkNumberConstraints } from '../constraint-checks.js';
import { DurationConstraintsSchema } from '../constraint-schemas.js';
import { buildNumberZod } from '../zod-builders.js';

const duration = {
    meta: meta('duration'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'number') {
                return makeError(view.name, 'type', 'number', typeof value);
            }
            return null;
        },
    },

    // Number-backed (milliseconds) — the shared numeric Zod builder, layering the
    // field's own numeric `constraints` (bounds / multiple_of) exactly as the MCP builder did.
    ZodProducing: { zodSchema: buildNumberZod },

    Constrainable: { constraintSchema: (): ZodTypeAny => DurationConstraintsSchema },

    // Ordered NUMERICALLY. Without a discipline the list query extracted `data->>'f'` as text and
    // sorted 10 before 9. `normalizeLiteral` renders a caller literal — a number, or text spelling
    // a decimal — in the stored form; anything else yields `null`, the descriptor's "can never
    // match" answer, so no comparison is built on a value that could raise.
    SqlComparable: {
        compareAs: 'numeric',
        storedForm: 'numeric',
        normalizeLiteral: normalizeNumericLiteral,
    },

    // Numeric bounds (duration is millisecond-backed) plus the duration-only
    // `non_negative` predicate — a time span is conventionally >= 0. `non_negative: false` is
    // NOT a rule, only `true` is, which is why the check is on the literal.
    ConstraintValidatable: {
        validateConstraints: (view, value): FieldValidationError[] => {
            if (typeof value !== 'number') return [];
            const rules = view.constraints ?? {};
            const errors = checkNumberConstraints(view.name, value, rules);
            if (rules.non_negative === true && value < 0) {
                errors.push(makeError(view.name, 'non_negative', '>= 0', value));
            }
            return errors;
        },
    },

    TemporalArithmetic: { dimension: 'span' },
} satisfies FieldTypeModule;

export default duration;
