// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0134 — display-field resolution precedence (US2 default/DRY, US3 override).
 *   entity: declared display_field → first `unique` field → null
 *   reference: field override → target entity default → null
 */

import { resolveEntityDisplayField, resolveReferenceDisplayField } from '../src/domain/resolve-display-field';
import type { EntityWithDetails, FieldRecord } from '../src/domain/types/schema';

function field(name: string, extra: Partial<FieldRecord> = {}): FieldRecord {
    return { name, field_type: 'string', is_required: false, ...extra } as unknown as FieldRecord;
}

function entity(name: string, fields: FieldRecord[], display_field?: string): EntityWithDetails {
    return { name, fields, ...(display_field ? { display_field } : {}) } as unknown as EntityWithDetails;
}

describe('resolveEntityDisplayField', () => {
    it('uses the declared display_field when present', () => {
        const e = entity('users', [field('name', { constraints: { unique: true } }), field('email')], 'email');
        expect(resolveEntityDisplayField(e)).toBe('email');
    });

    it('defaults to the first unique field when none declared', () => {
        const e = entity('users', [field('email'), field('name', { constraints: { unique: true } })]);
        expect(resolveEntityDisplayField(e)).toBe('name');
    });

    it('returns null when neither a declaration nor a unique field exists', () => {
        const e = entity('notes', [field('body'), field('author')]);
        expect(resolveEntityDisplayField(e)).toBeNull();
    });
});

describe('resolveReferenceDisplayField', () => {
    const users = entity('users', [field('name', { constraints: { unique: true } }), field('email')]);

    it('uses the per-reference override when present (US3)', () => {
        const ref = field('approver', { field_type: 'reference', references: 'users', display_field: 'email' });
        expect(resolveReferenceDisplayField(ref, users)).toBe('email');
    });

    it('falls back to the target entity default when no override (US2)', () => {
        const ref = field('owner_user', { field_type: 'reference', references: 'users' });
        expect(resolveReferenceDisplayField(ref, users)).toBe('name');
    });

    it('returns null when the target has no natural label', () => {
        const notes = entity('notes', [field('body')]);
        const ref = field('note', { field_type: 'reference', references: 'notes' });
        expect(resolveReferenceDisplayField(ref, notes)).toBeNull();
    });
});
