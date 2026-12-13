// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `geolocation` — a JSON object `{ latitude, longitude }` (jsonb-backed). Self-contained capability
 * module: value validation + MCP Zod. No scalar order (jsonb), not temporal; no
 * value-shape constraints of its own (Base).
 */
import { z } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { BaseConstraintsSchema } from '../constraint-schemas.js';

const geolocation = {
    meta: meta('geolocation'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'object' || value === null || Array.isArray(value)) {
                return makeError(view.name, 'type', 'object { latitude, longitude }', typeof value);
            }
            const obj = value as Record<string, unknown>;
            if (typeof obj.latitude !== 'number') {
                return makeError(view.name, 'type', 'number (latitude)', typeof obj.latitude);
            }
            if (typeof obj.longitude !== 'number') {
                return makeError(view.name, 'type', 'number (longitude)', typeof obj.longitude);
            }
            return null;
        },
    },

    ZodProducing: {
        zodSchema: (): z.ZodTypeAny => z.object({
            latitude: z.number(),
            longitude: z.number(),
        }),
    },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => BaseConstraintsSchema },
} satisfies FieldTypeModule;

export default geolocation;
