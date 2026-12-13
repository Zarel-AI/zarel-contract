// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails } from '@zarel-ai/contract-model/authoring';
import type { Locale } from '../src/parser/locale';

const EN = 'en' as Locale;

/**
 * spec-058 FR-001/FR-002/FR-003: a `markdown` field authored in YAML must parse,
 * and survive the toYAML() → fromYAML() round-trip with its type and string-like
 * constraints preserved.
 */
describe('EntitySerializer - markdown field round-trip (spec-058)', () => {
    const schema = (): EntityWithDetails => ({
        tenant_name: 'test-tenant',
        name: 'articles',
        i18n: { [EN]: { label: 'Articles' } },
        is_active: true,
        created_at: new Date('2026-01-01'),
        updated_at: new Date('2026-01-01'),
        policies: [],
        fields: [
            {
                tenant_name: 'test-tenant',
                entity_name: 'articles',
                name: 'body',
                i18n: { [EN]: { label: 'Body' } },
                field_type: 'markdown',
                is_required: true,
                constraints: { min_length: 1, max_length: 50000 },
                position: 0,
                is_active: true,
                created_at: new Date('2026-01-01'),
                updated_at: new Date('2026-01-01'),
            },
        ],
    });

    it('should serialize a markdown field as type: markdown', () => {
        const yaml = EntitySerializer.toYAML(schema());
        expect(yaml).toContain('type: markdown');
    });

    it('should round-trip type and constraints without loss', () => {
        const yaml = EntitySerializer.toYAML(schema());
        const parsed = EntitySerializer.fromYAML(yaml, 'test_user');

        expect(parsed).toHaveLength(1);
        expect(parsed[0].fields).toHaveLength(1);
        const field = parsed[0].fields[0];
        expect(field.field_type).toBe('markdown');
        expect(field.constraints).toEqual({ min_length: 1, max_length: 50000 });
    });

});
