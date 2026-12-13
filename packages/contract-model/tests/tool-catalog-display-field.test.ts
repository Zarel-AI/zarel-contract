// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-002 (reference-input-picker / ADR-0134 T007) — the effective display field
 * projected onto a reference FieldToolDefinition MUST equal the single-source
 * resolver `resolveReferenceDisplayField(field, targetEntity)`, across all four
 * resolution cases. This is the anti-drift gate (a lesson from an earlier review): the client
 * never re-derives the display field, so the projection must not diverge from the
 * resolver.
 */

import { mapFieldToToolDefinition } from '../src/domain/types/tool-catalog';
import { resolveReferenceDisplayField } from '../src/domain/resolve-display-field';
import type { EntityWithDetails, FieldRecord } from '../src/domain/types/schema';
import type { Locale } from '../src/parser/locale';

const EN = 'en' as Locale;

function field(name: string, extra: Partial<FieldRecord> = {}): FieldRecord {
    return { name, field_type: 'string', is_required: false, ...extra } as unknown as FieldRecord;
}

function entity(name: string, fields: FieldRecord[], display_field?: string): EntityWithDetails {
    return { name, fields, ...(display_field ? { display_field } : {}) } as unknown as EntityWithDetails;
}

// Target-entity catalog for the lookup passed into the mapper.
const plans = entity('plans', [field('plan_code', { constraints: { unique: true } }), field('label')]);
const users = entity('users', [field('email'), field('name', { constraints: { unique: true } })]);
const notes = entity('notes', [field('body'), field('author')]); // no natural label
const byName = new Map<string, EntityWithDetails>([
    ['plans', plans],
    ['users', users],
    ['notes', notes],
]);
const lookup = (name: string): EntityWithDetails | undefined => byName.get(name);

describe('QI-002 — mapFieldToToolDefinition projects the resolver output as display_field', () => {
    it('case 1: per-reference override wins', () => {
        const ref = field('plan', { field_type: 'reference', references: 'plans', display_field: 'label' });
        const def = mapFieldToToolDefinition(ref, EN, lookup);
        expect(def.display_field).toBe('label');
        expect(def.display_field).toBe(resolveReferenceDisplayField(ref, plans));
    });

    it('case 2: no override → target entity display_field', () => {
        const usersWithDisplay = entity('users', users.fields, 'email');
        const lk = (n: string): EntityWithDetails | undefined => (n === 'users' ? usersWithDisplay : byName.get(n));
        const ref = field('owner', { field_type: 'reference', references: 'users' });
        const def = mapFieldToToolDefinition(ref, EN, lk);
        expect(def.display_field).toBe('email');
        expect(def.display_field).toBe(resolveReferenceDisplayField(ref, usersWithDisplay));
    });

    it('case 3: no override, no entity display_field → first unique field', () => {
        const ref = field('owner', { field_type: 'reference', references: 'users' });
        const def = mapFieldToToolDefinition(ref, EN, lookup);
        expect(def.display_field).toBe('name'); // first unique in `users`
        expect(def.display_field).toBe(resolveReferenceDisplayField(ref, users));
    });

    it('case 4: no natural label → display_field omitted (resolver null)', () => {
        const ref = field('note', { field_type: 'reference', references: 'notes' });
        const def = mapFieldToToolDefinition(ref, EN, lookup);
        expect('display_field' in def).toBe(false);
        expect(resolveReferenceDisplayField(ref, notes)).toBeNull();
    });

    it('reference[] resolves the same way as reference', () => {
        const ref = field('plans', { field_type: 'reference[]', references: 'plans' });
        const def = mapFieldToToolDefinition(ref, EN, lookup);
        expect(def.display_field).toBe('plan_code');
        expect(def.display_field).toBe(resolveReferenceDisplayField(ref, plans));
    });

    it('omits display_field when no lookup is supplied (e.g. LLM tool synthesis)', () => {
        const ref = field('plan', { field_type: 'reference', references: 'plans' });
        const def = mapFieldToToolDefinition(ref, EN);
        expect('display_field' in def).toBe(false);
    });

    it('omits display_field for non-reference fields', () => {
        const def = mapFieldToToolDefinition(field('title', { field_type: 'string' }), EN, lookup);
        expect('display_field' in def).toBe(false);
    });
});
