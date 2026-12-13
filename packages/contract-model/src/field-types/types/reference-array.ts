// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `reference[]` — a collection of integer record ids (jsonb-backed). Self-contained capability
 * module: VALUE validation (is it an array of integer ids) + MCP Zod (input
 * shape: ids, id-only objects, or a connect/disconnect/set patch) + array constraints.
 *
 * This ships `reference[]`'s VALUE behavior only. Its cross-entity RELATIONSHIP semantics
 * ("which entity does it point at", collection resolution, owner-scope seeding) are a Non-Goal,
 * owned by the relationship layer — NOT a capability here.
 */
import { z } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { checkArrayConstraints } from '../constraint-checks.js';
import { ArrayConstraintsSchema } from '../constraint-schemas.js';

const referenceArray = {
    meta: meta('reference[]'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (!Array.isArray(value) || !value.every(v => typeof v === 'number' && Number.isInteger(v))) {
                return makeError(view.name, 'type', 'integer[]', typeof value);
            }
            return null;
        },
    },

    ZodProducing: {
        zodSchema(view): z.ZodTypeAny {
            // Each array element can be an integer ID or an inline object.
            const refArrayItem = z.union([z.number().int(), z.record(z.string(), z.unknown())]);
            let innerArray = z.array(refArrayItem);
            const c = view.constraints;
            if (c?.min_items !== undefined) {
                innerArray = innerArray.min(c.min_items as number);
            }
            if (c?.max_items !== undefined) {
                innerArray = innerArray.max(c.max_items as number);
            }
            // LLMs sometimes return [{id:2},{id:4}] instead of [2,4] — normalize id-only objects.
            const coerced = z.preprocess((val) => {
                if (!Array.isArray(val)) return val;
                return val.map((item: unknown) => {
                    if (typeof item === 'object' && item !== null && 'id' in item) {
                        const obj = item as Record<string, unknown>;
                        // Only normalize {id: X} with no other keys.
                        if (Object.keys(obj).length === 1) return obj.id;
                    }
                    return item;
                });
            }, innerArray);
            let arraySchema: z.ZodTypeAny = coerced;
            if (c?.unique_items === true) {
                arraySchema = coerced.refine(
                    (arr) => {
                        // Use structural equality via JSON.stringify so inline objects
                        // are properly deduplicated (Set uses reference equality).
                        const serialized = arr.map((item: unknown) =>
                            typeof item === 'object' && item !== null ? JSON.stringify(item) : item,
                        );
                        return new Set(serialized).size === arr.length;
                    },
                    { message: 'Array items must be unique' },
                );
            }
            // Also accept a patch operation {connect?, disconnect?, set?}.
            const patchSchema = z.object({
                connect: z.array(z.number().int()).optional(),
                disconnect: z.array(z.number().int()).optional(),
                set: z.array(z.number().int()).optional(),
            }).refine(
                (obj) => obj.connect !== undefined || obj.disconnect !== undefined || obj.set !== undefined,
                { message: 'Patch must include at least one of: connect, disconnect, set' },
            );
            return z.union([arraySchema, patchSchema]);
        },
    },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => ArrayConstraintsSchema },

    // Collection rules. Guarded on `Array.isArray` rather than casting — the
    // predecessor's `value as unknown[]` would have length-checked a STRING as a collection.
    ConstraintValidatable: {
        validateConstraints: (view, value): FieldValidationError[] => (Array.isArray(value)
            ? checkArrayConstraints(view.name, value, view.constraints ?? {})
            : []),
    },
} satisfies FieldTypeModule;

export default referenceArray;
