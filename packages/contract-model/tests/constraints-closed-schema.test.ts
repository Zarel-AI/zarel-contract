// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0121 QI gate — the field `constraints` block is a CLOSED, type-aware
 * value-conformance surface. Each field type admits exactly its valid keys via
 * a `.strict()` per-type schema, so:
 *   - a valid block for the field type parses;
 *   - an unknown key (typo) is rejected at parse;
 *   - a key not valid for the field type (e.g. `pattern` on a number, `minimum`
 *     on a string) is rejected at parse;
 *   - `unique` is accepted (it absorbs the former standalone `is_unique` flag);
 *   - the LEGACY authoring keys `validation_rules` (field) and `is_unique`
 *     (top-level field flag) are rejected — the strict `FieldSchema` treats
 *     them as unknown keys. No compatibility shim, no silent drop.
 */

import { FieldSchema } from '../src/parser';

const ok = (field: unknown): void => expect(FieldSchema.safeParse(field).success).toBe(true);
const bad = (field: unknown): void => expect(FieldSchema.safeParse(field).success).toBe(false);

describe('ADR-0121 — closed, type-aware field `constraints`', () => {
    it('accepts a valid string constraints block', () => {
        ok({
            name: 'slug',
            type: 'string',
            constraints: { min_length: 3, max_length: 30, pattern: '^[a-z0-9_-]+$', unique: true },
        });
    });

    it('accepts a valid number constraints block', () => {
        ok({ name: 'score', type: 'number', constraints: { minimum: 300, maximum: 850, multiple_of: 5 } });
    });

    it('accepts `unique: true` (absorbs the former is_unique flag) on any field type', () => {
        ok({ name: 'flag', type: 'boolean', constraints: { unique: true } });
        ok({ name: 'code', type: 'string', constraints: { unique: true } });
    });

    it('rejects an UNKNOWN constraint key (typo)', () => {
        bad({ name: 'slug', type: 'string', constraints: { min_lengthh: 3 } });
    });

    it('rejects a constraint key that is not valid for the field type', () => {
        // `pattern` is a string-family key — invalid on a number field.
        bad({ name: 'score', type: 'number', constraints: { pattern: '^\\d+$' } });
        // `minimum` is a number-family key — invalid on a string field.
        bad({ name: 'slug', type: 'string', constraints: { minimum: 0 } });
    });

    it('rejects the legacy field key `validation_rules` (unknown key on the strict FieldSchema)', () => {
        bad({ name: 'email', type: 'string', validation_rules: { pattern: '^x$' } });
    });

    it('rejects the legacy top-level field flag `is_unique` (unknown key on the strict FieldSchema)', () => {
        bad({ name: 'email', type: 'string', is_unique: true });
    });

    it('rejects `unique` nested inside a composition branch (uniqueness is a top-level-only predicate)', () => {
        // Enforcement reads only top-level `constraints.unique`; a nested `unique`
        // would be a silent no-op, so the closed schema rejects it (fail-loud).
        bad({ name: 'doc', type: 'string', constraints: { any_of: [{ unique: true }] } });
    });
});
