// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { mapFieldToToolDefinition } from '@zarel-ai/contract-model/authoring';
import type { FieldRecord } from '@zarel-ai/contract-model/authoring';
import type { Locale } from '../src/parser/locale';

const EN = 'en' as Locale;

/**
 * spec-058 FR-008: a markdown field must surface as `type: 'markdown'` through the
 * shared field projection used by both entity and tool catalogs.
 */
describe('mapFieldToToolDefinition - markdown (spec-058)', () => {
    const field = (): FieldRecord => ({
        tenant_name: 'test-tenant',
        entity_name: 'articles',
        name: 'body',
        i18n: {},
        field_type: 'markdown',
        is_required: true,
        constraints: { max_length: 50000 },
        position: 0,
        is_active: true,
        created_at: new Date('2026-01-01'),
        updated_at: new Date('2026-01-01'),
    });

    it('preserves field_type \'markdown\' as type \'markdown\'', () => {
        const def = mapFieldToToolDefinition(field(), EN);
        expect(def.type).toBe('markdown');
    });

    it('carries string-like constraints through the projection', () => {
        const def = mapFieldToToolDefinition(field(), EN);
        expect(def.constraints).toEqual({ max_length: 50000 });
    });
});
