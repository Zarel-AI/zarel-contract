// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { mapFieldToToolDefinition } from '@zarel-ai/contract-model/authoring';
import type { FieldRecord } from '@zarel-ai/contract-model/authoring';
import type { Locale } from '../src/parser/locale';

const EN = 'en' as Locale;
const ES = 'es' as Locale;

/**
 * Enum value i18n labels must reach the tool/entity catalog: the projection
 * resolves the field's i18n sidecar `values` map (requested locale → canonical
 * `en`) and emits it as `values` alongside the raw `options`, so UIs can render
 * a localized label with a raw-code fallback.
 */
describe('mapFieldToToolDefinition - enum values (i18n labels)', () => {
    const enumField = (): FieldRecord => ({
        tenant_name: 'test-tenant',
        entity_name: 'apps',
        name: 'status',
        field_type: 'enum',
        is_required: true,
        options: ['requested', 'active', 'failed'],
        position: 0,
        is_active: true,
        i18n: {
            [EN]: { label: 'App Status', values: { requested: 'Requested', active: 'Active', failed: 'Failed' } },
            [ES]: { label: 'Estado', values: { requested: 'Solicitada', active: 'Activa' } },
        },
        created_at: new Date('2026-01-01'),
        updated_at: new Date('2026-01-01'),
    });

    it('emits resolved values for the requested locale (with per-value en fallback)', () => {
        const def = mapFieldToToolDefinition(enumField(), ES);
        expect(def.values).toEqual({ requested: 'Solicitada', active: 'Activa', failed: 'Failed' });
    });

    it('falls back to canonical en per-value when the requested locale omits a label', () => {
        // `failed` has no es label → the resolver fills it from canonical en.
        const def = mapFieldToToolDefinition(enumField(), ES);
        expect(def.values?.failed).toBe('Failed');
    });

    it('keeps the raw options list intact alongside the labels', () => {
        const def = mapFieldToToolDefinition(enumField(), EN);
        expect(def.options).toEqual(['requested', 'active', 'failed']);
    });

    it('omits values entirely when the enum has no authored labels', () => {
        const bare: FieldRecord = { ...enumField(), i18n: {} };
        const def = mapFieldToToolDefinition(bare, EN);
        expect(def.values).toBeUndefined();
    });
});
