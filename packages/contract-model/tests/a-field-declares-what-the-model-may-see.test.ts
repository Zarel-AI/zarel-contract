// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `model:` on a stored or a computed field: the vocabulary is closed, and a field holding a
 * state cannot be kept from the model that is told its transitions.
 */

import { FieldSchema } from '../src/parser/entity-schemas';

describe('`model:` on a field', () => {
    it.each(['visible', 'reference', 'absent'])('takes `%s`, on a stored field and on a computed one', (model) => {
        expect(FieldSchema.safeParse({ name: 'cbu', type: 'string', model }).success).toBe(true);
        expect(FieldSchema.safeParse({ name: 'margin', type: 'number', model, compute: { expression: '1 + 1', strategy: 'read', cache: false } }).success).toBe(true);
    });

    it('refuses anything else', () => {
        expect(FieldSchema.safeParse({ name: 'cbu', type: 'string', model: 'hidden' }).success).toBe(false);
    });

    it('defaults to `derived`, a written value that asks `modelVisibilityOf`', () => {
        const parsed = FieldSchema.parse({ name: 'cbu', type: 'string', personal: true });
        expect(parsed.model).toBe('derived');
    });

    const state = { name: 'status', type: 'string', transitions: [{ name: 'a->b' }] };
    it.each(['reference', 'absent'])('refuses `%s` on a field holding a state', (model) => {
        const parsed = FieldSchema.safeParse({ ...state, model });
        expect(parsed.success).toBe(false);
        expect(JSON.stringify(parsed.error?.issues)).toContain('holds a state');
    });

    it('CONTROL — a field holding a state may say `visible`', () => {
        expect(FieldSchema.safeParse({ ...state, model: 'visible' }).success).toBe(true);
    });
});
