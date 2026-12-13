// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0106 — `binding` is surfaced on the LLM-facing field tool definition, so
 * the reasoner knows a field is server-authoritative / rule-constrained.
 */

import { mapFieldToToolDefinition } from '../src/domain/types/tool-catalog';
import type { FieldRecord } from '../src/domain/types/schema';
import type { Locale } from '../src/parser/locale';

const EN = 'en' as Locale;

const base = (over: Partial<FieldRecord> & Pick<FieldRecord, 'name' | 'field_type'>): FieldRecord => ({
    tenant_name: 't', entity_name: 'payment', i18n: {} as FieldRecord['i18n'],
    is_required: false, position: 0, is_active: true,
    created_at: new Date(), updated_at: new Date(), ...over,
});

describe('mapFieldToToolDefinition — binding (ADR-0106)', () => {
    it('surfaces a bind binding', () => {
        const def = mapFieldToToolDefinition(base({ name: 'recipient', field_type: 'string', binding: { bind: 'actor.user_name' } }), EN);
        expect(def.binding).toEqual({ bind: 'actor.user_name' });
    });

    it('surfaces an assert-rule binding', () => {
        const def = mapFieldToToolDefinition(base({ name: 'amount', field_type: 'number', binding: { assert: 'value <= quote.cap' } }), EN);
        expect(def.binding).toEqual({ assert: 'value <= quote.cap' });
    });

    it('omits binding when the field declares none', () => {
        const def = mapFieldToToolDefinition(base({ name: 'note', field_type: 'string' }), EN);
        expect('binding' in def).toBe(false);
    });
});
