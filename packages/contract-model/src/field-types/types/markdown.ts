// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `markdown` — Markdown-formatted text. Self-contained capability module: value
 * validation (a string), MCP Zod (same string builder as `string`), and string constraints. The
 * MCP-only " (Markdown text)" description hint stays in the mcp adapter's description builder
 * (presentation) — recognized there by the module's identity, not a `type === 'markdown'` literal.
 */
import type { ZodTypeAny } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { checkStringConstraints } from '../constraint-checks.js';
import { StringConstraintsSchema } from '../constraint-schemas.js';
import { buildStringZod } from '../zod-builders.js';

const markdown = {
    meta: meta('markdown'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (typeof value !== 'string') {
                return makeError(view.name, 'type', 'string', typeof value);
            }
            return null;
        },
    },

    ZodProducing: { zodSchema: buildStringZod },

    Constrainable: { constraintSchema: (): ZodTypeAny => StringConstraintsSchema },

    // The author's `constraints` for the string family. A non-string value cannot
    // reach here through the write path — `validateConstraints` runs only after `Validatable`
    // passed — so the guard is honesty about the signature, not a reachable branch, and it
    // replaces the `value as string` the map-based predecessor carried.
    ConstraintValidatable: {
        validateConstraints: (view, value): FieldValidationError[] => (typeof value === 'string'
            ? checkStringConstraints(view.name, value, view.constraints ?? {})
            : []),
    },
} satisfies FieldTypeModule;

export default markdown;
