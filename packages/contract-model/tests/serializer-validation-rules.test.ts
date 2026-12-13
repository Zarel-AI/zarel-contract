// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails } from '@zarel-ai/contract-model/authoring';
import type { Locale } from '../src/parser/locale';

const EN = 'en' as Locale;

/**
 * ADR-0017 / ADR-0121 Round-trip tests for field `constraints` (closed,
 * type-aware value conformance; `unique` absorbs the former is_unique flag).
 * These tests ensure that field-level constraints survive the
 * toYAML() → fromYAML() cycle.
 */
describe('EntitySerializer - constraints round-trip (ADR-0017 / ADR-0121)', () => {
    const createMockSchema = (overrides: Partial<EntityWithDetails> = {}): EntityWithDetails => ({
        tenant_name: 'test-tenant',
        name: 'test_entity',
        i18n: { [EN]: { label: 'Test Entity', description: 'Test entity for constraints' } },
        is_active: true,
        created_at: new Date('2026-01-01'),
        updated_at: new Date('2026-01-01'),
        fields: [],
        policies: [],
        ...overrides,
    });

    describe('constraints.unique field round-trip', () => {
        it('should preserve constraints.unique: true through YAML round-trip', () => {
            const schema = createMockSchema({
                fields: [
                    {
                        tenant_name: 'test-tenant',
                        entity_name: 'test_entity',
                        name: 'email',
                        i18n: { [EN]: { label: 'Email Address' } },
                        field_type: 'string',
                        is_required: true,
                        constraints: { unique: true },
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAML(schema);
            expect(yaml).toContain('unique: true');

            const parsed = EntitySerializer.fromYAML(yaml, 'test_user');
            expect(parsed).toHaveLength(1);
            expect(parsed[0].fields).toHaveLength(1);
            expect(parsed[0].fields[0].constraints).toEqual({ unique: true });
        });

        it('should omit constraints from YAML export when empty (minimalist approach)', () => {
            const schema = createMockSchema({
                fields: [
                    {
                        tenant_name: 'test-tenant',
                        entity_name: 'test_entity',
                        name: 'description',
                        i18n: { [EN]: { label: 'Description' } },
                        field_type: 'string',
                        is_required: false,
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAML(schema);
            expect(yaml).not.toContain('unique');
        });
    });

    describe('constraints field round-trip', () => {
        it('should preserve constraints with pattern through YAML round-trip', () => {
            const schema = createMockSchema({
                fields: [
                    {
                        tenant_name: 'test-tenant',
                        entity_name: 'test_entity',
                        name: 'email',
                        i18n: { [EN]: { label: 'Email' } },
                        field_type: 'string',
                        is_required: true,
                        constraints: {
                            pattern: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
                        },
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAML(schema);
            expect(yaml).toContain('constraints');
            expect(yaml).toContain('pattern');

            const parsed = EntitySerializer.fromYAML(yaml, 'test_user');
            expect(parsed).toHaveLength(1);
            expect(parsed[0].fields).toHaveLength(1);
            expect(parsed[0].fields[0].constraints).toEqual({
                pattern: '^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$',
            });
        });

        it('should preserve constraints with minimum/maximum for number fields (ADR-0045)', () => {
            const schema = createMockSchema({
                fields: [
                    {
                        tenant_name: 'test-tenant',
                        entity_name: 'test_entity',
                        name: 'credit_score',
                        i18n: { [EN]: { label: 'Credit Score' } },
                        field_type: 'number',
                        is_required: true,
                        constraints: {
                            minimum: 300,
                            maximum: 850,
                        },
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAML(schema);
            expect(yaml).toContain('constraints');
            expect(yaml).toContain('minimum: 300');
            expect(yaml).toContain('maximum: 850');

            const parsed = EntitySerializer.fromYAML(yaml, 'test_user');
            expect(parsed).toHaveLength(1);
            expect(parsed[0].fields).toHaveLength(1);
            expect(parsed[0].fields[0].constraints).toEqual({
                minimum: 300,
                maximum: 850,
            });
        });

        it('should preserve unique and pattern constraints together', () => {
            const schema = createMockSchema({
                fields: [
                    {
                        tenant_name: 'test-tenant',
                        entity_name: 'test_entity',
                        name: 'phone',
                        i18n: { [EN]: { label: 'Phone Number' } },
                        field_type: 'string',
                        is_required: true,
                        constraints: {
                            unique: true,
                            pattern: '^\\+?[1-9]\\d{1,14}$',
                        },
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAML(schema);
            expect(yaml).toContain('unique: true');
            expect(yaml).toContain('constraints');
            expect(yaml).toContain('pattern');

            const parsed = EntitySerializer.fromYAML(yaml, 'test_user');
            expect(parsed).toHaveLength(1);
            expect(parsed[0].fields).toHaveLength(1);
            expect(parsed[0].fields[0].constraints).toEqual({
                unique: true,
                pattern: '^\\+?[1-9]\\d{1,14}$',
            });
        });

        it('should omit constraints when empty', () => {
            const schema = createMockSchema({
                fields: [
                    {
                        tenant_name: 'test-tenant',
                        entity_name: 'test_entity',
                        name: 'description',
                        i18n: { [EN]: { label: 'Description' } },
                        field_type: 'string',
                        is_required: false,
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAML(schema);
            expect(yaml).not.toContain('constraints');
        });
    });

    describe('complex constraints scenarios', () => {
        it('should handle multiple constraints on a single field (ADR-0045)', () => {
            const schema = createMockSchema({
                fields: [
                    {
                        tenant_name: 'test-tenant',
                        entity_name: 'test_entity',
                        name: 'price',
                        i18n: { [EN]: { label: 'Price' } },
                        field_type: 'number',
                        is_required: true,
                        constraints: {
                            minimum: 0.01,
                            maximum: 999999.99,
                        },
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAML(schema);
            const parsed = EntitySerializer.fromYAML(yaml, 'test_user');

            expect(parsed[0].fields[0].constraints).toEqual({
                minimum: 0.01,
                maximum: 999999.99,
            });
        });

        it('should preserve string length constraints', () => {
            const schema = createMockSchema({
                fields: [
                    {
                        tenant_name: 'test-tenant',
                        entity_name: 'test_entity',
                        name: 'slug',
                        i18n: { [EN]: { label: 'Slug' } },
                        field_type: 'string',
                        is_required: false,
                        constraints: {
                            min_length: 3,
                            max_length: 30,
                        },
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAML(schema);
            const parsed = EntitySerializer.fromYAML(yaml, 'test_user');

            expect(parsed[0].fields[0].constraints).toEqual({
                min_length: 3,
                max_length: 30,
            });
        });
    });
});
