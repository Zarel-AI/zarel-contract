// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0153 D1 — a `personal` field is marked on its catalog definition, so a client does not offer
 * a filter or a sort the list door refuses.
 */

import { mapFieldToToolDefinition } from '../src/domain/types/tool-catalog';
import type { FieldRecord } from '../src/domain/types/schema';
import type { Locale } from '../src/parser/locale';

const EN = 'en' as Locale;

const base = (over: Partial<FieldRecord> & Pick<FieldRecord, 'name' | 'field_type'>): FieldRecord => ({
    tenant_name: 't', entity_name: 'patients', i18n: {} as FieldRecord['i18n'],
    is_required: false, position: 0, is_active: true,
    created_at: new Date(), updated_at: new Date(), ...over,
});

describe('mapFieldToToolDefinition — personal (ADR-0153 D1)', () => {
    it('marks a personal field', () => {
        const def = mapFieldToToolDefinition(base({ name: 'email', field_type: 'string', is_personal: true }), EN);
        expect(def.personal).toBe(true);
    });

    it('omits the mark on a field that is not personal', () => {
        for (const is_personal of [false, undefined]) {
            const def = mapFieldToToolDefinition(base({ name: 'status', field_type: 'string', is_personal }), EN);
            expect('personal' in def).toBe(false);
        }
    });
});
