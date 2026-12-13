// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `reference` — a single integer record id. Self-contained capability module:
 * VALUE validation (an integer id) + MCP Zod (integer id or inline object for composite
 * create). No value-shape constraints of its own (Base).
 *
 * This ships `reference`'s VALUE behavior only. Its cross-entity RELATIONSHIP semantics
 * ("which entity does it point at", dependency resolution) are a Non-Goal, owned by the
 * relationship layer — recognized elsewhere via the `referential` metadatum, not a capability here.
 */
import { z } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { normalizeNumericLiteral } from '../numeric-literal.js';
import { BaseConstraintsSchema } from '../constraint-schemas.js';

const reference = {
    meta: meta('reference'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'number' || !Number.isInteger(value)) {
                return makeError(view.name, 'type', 'integer', typeof value);
            }
            return null;
        },
    },

    // Accept an integer ID or an inline object for composite create.
    ZodProducing: {
        zodSchema: (): z.ZodTypeAny => z.union([z.number().int(), z.record(z.string(), z.unknown())]),
    },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => BaseConstraintsSchema },

    // A reference stores a record ID — `storage: 'number'`, exactly like `number` and `duration`.
    // It was omitted when the `numeric` discipline landed, so `?sort=customer:asc` ordered ids
    // 10, 100, 2, 9: the same defect, one type over. Found by a review censusing `meta.storage`
    // instead of the two types the fix was written for, and the census clause in
    // `ordering-discipline.test.ts` now closes the class rather than freezing the gap.
    SqlComparable: {
        compareAs: 'numeric',
        storedForm: 'numeric',
        normalizeLiteral: normalizeNumericLiteral,
    },
} satisfies FieldTypeModule;

export default reference;
