// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Byte-identical non-regression proof for the contract-side derived unions (ADR-0124
 * step 1, QI-001). The three unions (`FieldType`, `ENTITY_FIELD_TYPES`/`EntityFieldType`,
 * the Zod `FieldSchema.type` mirror) now DERIVE from the registry; these tests freeze
 * their prior hand-written shape and assert the derivation equals it exactly — same
 * members, same order, and (for the Zod mirror) same accepted-input AND normalized-output
 * sets including the `ref`/`ref[]` aliases.
 */
import { ENTITY_FIELD_TYPES, FieldSchema } from '../src/parser/entity-schemas.js';
import type { FieldType } from '../src/domain/types/schema.js';

type EntityFieldType = typeof ENTITY_FIELD_TYPES[number];

// The frozen vocabulary (16, canonical order) — the oracle. `enum[]` joined on 2026-08-18;
// it sits beside `enum` for the same reason `reference[]` sits beside `reference`.
const FROZEN_FIELD_TYPES = [
    'string', 'number', 'boolean', 'enum', 'enum[]', 'date', 'datetime', 'time', 'period', 'duration',
    'reference', 'reference[]', 'currency', 'address', 'geolocation', 'markdown',
] as const;

// The accepted-input set is the 16 types and nothing else (the `ref` / `ref[]` aliases are gone).

// A minimal valid field object for a given `type` input: supplies exactly the extra
// keys each type's DECLARATION requires, so the only thing under test is the `type`
// enum + its normalizing transform. reference→references, currency→config.default_currency,
// and (ADR-0125) enum→options — the last now a module-owned `DeclarationValidatable` rule
// enforced at publish too (previously only at field-creation).
const fieldFor = (type: string): Record<string, unknown> => {
    const base: Record<string, unknown> = { name: 'f', type };
    if (['reference', 'reference[]'].includes(type)) base.references = 'users';
    if (type === 'currency') base.config = { default_currency: 'USD' };
    if (type === 'enum' || type === 'enum[]') base.options = ['open', 'closed'];
    return base;
};

describe('ADR-0124 — FieldType / ENTITY_FIELD_TYPES derive byte-identically', () => {
    it('ENTITY_FIELD_TYPES equals the frozen 16 in canonical order', () => {
        expect([...ENTITY_FIELD_TYPES]).toEqual([...FROZEN_FIELD_TYPES]);
    });

    it('FieldType / EntityFieldType are type-identical to the frozen union', () => {
        // Compile-time intent (ts-jest is transpile-only so this documents rather than
        // gates; the real type gate is `typecheck:all` compiling every FieldType consumer,
        // plus the ENTITY_FIELD_TYPES runtime check above and the registry FIELD_TYPE_NAMES test).
        const asFieldType: FieldType[] = [...FROZEN_FIELD_TYPES];
        const asEntity: EntityFieldType[] = [...FROZEN_FIELD_TYPES];
        expect(new Set([...asFieldType, ...asEntity])).toEqual(new Set(FROZEN_FIELD_TYPES));
    });
});

describe('ADR-0124 — Zod FieldSchema.type mirror derives byte-identically', () => {

    it('rejects a non-member type', () => {
        expect(FieldSchema.safeParse(fieldFor('bogus')).success).toBe(false);
        expect(FieldSchema.safeParse(fieldFor('reference[')).success).toBe(false);
    });

    it('accepts each of the 16 types as written, and refuses the retired `ref` / `ref[]` aliases', () => {
        for (const input of FROZEN_FIELD_TYPES) {
            const r = FieldSchema.safeParse(fieldFor(input));
            expect(r.success).toBe(true);
            if (r.success) expect((r.data as { type: string }).type).toBe(input);
        }
        expect(FieldSchema.safeParse(fieldFor('ref')).success).toBe(false);
        expect(FieldSchema.safeParse(fieldFor('ref[]')).success).toBe(false);
    });
});
