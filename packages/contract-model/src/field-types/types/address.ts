// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `address` — a JSON object `{ street, city, state?, zip?, country }` (jsonb-backed). Self-contained
 * capability module: value validation + MCP Zod. No scalar order (jsonb), not temporal;
 * no value-shape constraints of its own (Base).
 */
import { z } from 'zod';
import { ownValue } from '@zarel-ai/core';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { BaseConstraintsSchema } from '../constraint-schemas.js';

const address = {
    meta: meta('address'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
                return makeError(view.name, 'type', 'object { street, city, state, zip, country }', typeof value);
            }
            const obj = value as Record<string, unknown>;
            const requiredKeys = ['street', 'city', 'country'];
            for (const key of requiredKeys) {
                if (typeof ownValue(obj, key) !== 'string') {
                    return makeError(view.name, 'type', `string (${key})`, typeof ownValue(obj, key));
                }
            }
            for (const key of ['state', 'zip']) {
                if (ownValue(obj, key) !== undefined && typeof ownValue(obj, key) !== 'string') {
                    return makeError(view.name, 'type', `string (${key})`, typeof ownValue(obj, key));
                }
            }
            return null;
        },
    },

    ZodProducing: {
        zodSchema: (): z.ZodTypeAny => z.object({
            street: z.string(),
            city: z.string(),
            state: z.string().optional(),
            zip: z.string().optional(),
            country: z.string(),
        }),
    },

    IdentifiesPerson: { refusalPhrase: 'is an address' },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => BaseConstraintsSchema },
} satisfies FieldTypeModule;

export default address;
