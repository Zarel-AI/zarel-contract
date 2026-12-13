// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `number` — a numeric value. Self-contained capability module: value
 * validation, MCP Zod (numeric bounds), and number constraints.
 */
import type { ZodTypeAny } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { normalizeNumericLiteral } from '../numeric-literal.js';
import { checkNumberConstraints } from '../constraint-checks.js';
import { NumberConstraintsSchema } from '../constraint-schemas.js';
import { buildNumberZod } from '../zod-builders.js';

const number = {
    meta: meta('number'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'number') {
                return makeError(view.name, 'type', 'number', typeof value);
            }
            return null;
        },
    },

    ZodProducing: { zodSchema: buildNumberZod },

    Constrainable: { constraintSchema: (): ZodTypeAny => NumberConstraintsSchema },

    // Ordered NUMERICALLY. Without a discipline the list query extracted `data->>'f'` as text and
    // sorted 10 before 9. `normalizeLiteral` renders a caller literal — a number, or text spelling
    // a decimal — in the stored form; anything else yields `null`, the descriptor's "can never
    // match" answer, so no comparison is built on a value that could raise.
    SqlComparable: {
        compareAs: 'numeric',
        storedForm: 'numeric',
        normalizeLiteral: normalizeNumericLiteral,
    },

    // The JSON-Schema numeric bounds the author declared.
    ConstraintValidatable: {
        validateConstraints: (view, value): FieldValidationError[] => (typeof value === 'number'
            ? checkNumberConstraints(view.name, value, view.constraints ?? {})
            : []),
    },
} satisfies FieldTypeModule;

export default number;
