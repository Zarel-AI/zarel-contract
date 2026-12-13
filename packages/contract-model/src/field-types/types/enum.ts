// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `enum` — a string constrained to a declared `options` set. Self-contained capability
 * module: value validation (string ∈ options), MCP Zod (`z.enum`), constraints, and a
 * DECLARATION rule (an enum must declare non-empty `options`).
 *
 * The enum state-machine/TRANSITION structural validation stays in the contract parser
 * (`contract-validator.ts`, a `field-type:concrete`) — it validates the field *declaration's*
 * transitions, an irreducibly enum-specific concept, not a stored VALUE.
 */
import { z } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { BaseConstraintsSchema } from '../constraint-schemas.js';

const enumType = {
    meta: meta('enum'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'string') {
                return makeError(view.name, 'type', 'string (enum)', typeof value);
            }
            if (view.options && !view.options.includes(value)) {
                return {
                    field: view.name,
                    constraint: 'enum',
                    expected: view.options,
                    actual: value,
                    message: `Field '${view.name}' must be one of: ${view.options.join(', ')}`,
                };
            }
            return null;
        },
    },

    ZodProducing: {
        zodSchema(view): z.ZodTypeAny {
            if (view.options && view.options.length > 0) {
                return z.enum(view.options as [string, ...string[]]);
            }
            return z.string();
        },
    },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => BaseConstraintsSchema },

    // A scalar closed set: the member IS the value.
    ClosedSet: { valueOfMember: (member: string): string => member },

    // An enum field's DECLARATION must name its options (retires field-service's inline check).
    DeclarationValidatable: {
        validateDeclaration: (decl): string | null =>
            decl.options && decl.options.length > 0 ? null : 'Enum fields must have options',
    },
} satisfies FieldTypeModule;

export default enumType;
