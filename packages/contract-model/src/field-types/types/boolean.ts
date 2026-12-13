// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `boolean` — a true/false value. Self-contained capability module: value
 * validation + MCP Zod. No value-shape constraints of its own (Base).
 */
import { z } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { BaseConstraintsSchema } from '../constraint-schemas.js';

const boolean = {
    meta: meta('boolean'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'boolean') {
                return makeError(view.name, 'type', 'boolean', typeof value);
            }
            return null;
        },
    },

    ZodProducing: { zodSchema: (): z.ZodBoolean => z.boolean() },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => BaseConstraintsSchema },
} satisfies FieldTypeModule;

export default boolean;
