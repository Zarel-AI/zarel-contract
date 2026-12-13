// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A state-machine-governed field is marked on its catalog definition with the state it is
 * born at, and a create takes no value for it: `verbInputFields` is the one reading of a verb's
 * input, shared by the MCP tools and the Dashboard's forms.
 */

import { BARE_VERB, mapFieldToToolDefinition, verbInputFields } from '../src/domain/types/tool-catalog';
import type { FieldRecord } from '../src/domain/types/schema';
import type { Locale } from '../src/parser/locale';

const EN = 'en' as Locale;

const base = (over: Partial<FieldRecord> & Pick<FieldRecord, 'name' | 'field_type'>): FieldRecord => ({
    tenant_name: 't', entity_name: 'orders', i18n: {} as FieldRecord['i18n'],
    is_required: false, position: 0, is_active: true,
    created_at: new Date(), updated_at: new Date(), ...over,
});

const STATUS = base({
    name: 'status',
    field_type: 'enum',
    is_required: true,
    options: ['draft', 'open', 'closed'],
    default_value: 'open',
    transitions: [{ from: 'open', to: 'closed' }],
});

describe('mapFieldToToolDefinition — governed', () => {
    it('marks a governed field with its declared default as the initial state, not its first option', () => {
        expect(mapFieldToToolDefinition(STATUS, EN).governed).toEqual({ initial: 'open' });
    });

    it('reads a stored default as the machine compares states, its string form', () => {
        const flag = base({ name: 'live', field_type: 'boolean', default_value: false, transitions: [{ from: 'false', to: 'true' }] });
        expect(mapFieldToToolDefinition(flag, EN).governed).toEqual({ initial: 'false' });
    });

    it('omits the mark on a field that declares no transition', () => {
        for (const transitions of [undefined, []]) {
            const def = mapFieldToToolDefinition(base({ name: 'kind', field_type: 'enum', options: ['a'], transitions }), EN);
            expect('governed' in def).toBe(false);
        }
    });
});

describe('verbInputFields — verb-aware', () => {
    const fields = [
        mapFieldToToolDefinition(base({ name: 'title', field_type: 'string', is_required: true }), EN),
        mapFieldToToolDefinition(STATUS, EN),
        mapFieldToToolDefinition(base({ name: 'total', field_type: 'number', compute: { expression: '1', strategy: 'read', cache: false } as never }), EN),
    ];

    it('a create takes neither a computed nor a governed field: the record is born at its initial state', () => {
        expect(verbInputFields(fields, 'create', BARE_VERB).map((f) => f.name)).toEqual(['title']);
    });

    it('an update keeps the governed field, a value there being a transition request', () => {
        expect(verbInputFields(fields, 'update', BARE_VERB).map((f) => f.name)).toEqual(['title', 'status']);
    });

    it('through an action, only what it declares it writes, and still never a computed field', () => {
        expect(verbInputFields(fields, 'update', { writes: ['status', 'total'] }).map((f) => f.name)).toEqual(['status']);
        expect(verbInputFields(fields, 'update', { writes: ['title'] }).map((f) => f.name)).toEqual(['title']);
        // A create action cannot reach a governed field even naming it: publish refuses that entry.
        expect(verbInputFields(fields, 'create', { writes: ['title', 'status'] }).map((f) => f.name)).toEqual(['title']);
    });
});
