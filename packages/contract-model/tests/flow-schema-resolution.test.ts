// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { resolveFlowSchemas, declarationOfField } from '../src/domain/flow-schema';
import type { FieldRecord } from '../src/domain/types/schema';

const field = (over: Partial<FieldRecord>): FieldRecord => ({
    tenant_name: 't', entity_name: 'orders', name: 'total', field_type: 'currency', i18n: {}, is_required: true,
    config: { default_currency: 'BRL' }, constraints: { maximum: 10 }, position: 0, is_active: true,
    created_at: new Date(0), updated_at: new Date(0), ...over,
} as FieldRecord);

describe('resolveFlowSchemas', () => {
    const entities = new Map([['orders', [field({}), field({ name: 'note', field_type: 'string', is_required: false, config: undefined, constraints: undefined })].map(declarationOfField)]]);
    const fieldsOf = (entity: string): ReturnType<typeof entities.get> => entities.get(entity);

    it('takes a named field as the entity\'s own declaration, required included', () => {
        const out = resolveFlowSchemas([{ name: 's', from: 'orders', take: ['total'], fields: [] }], fieldsOf);
        expect(out.s?.fields).toEqual([{ name: 'total', type: 'currency', required: true, config: { default_currency: 'BRL' }, constraints: { maximum: 10 } }]);
    });

    it('keeps a declared field as authored, beside a named one', () => {
        const own = { name: 'extra', type: 'string', required: false } as const;
        const out = resolveFlowSchemas([{ name: 's', description: 'd', from: 'orders', take: ['note'], fields: [own] }], fieldsOf);
        expect(out.s).toEqual({ description: 'd', fields: [{ name: 'note', type: 'string', required: false }, own] });
    });

    it('refuses an entity the contract lacks and a field the entity lacks, naming each', () => {
        expect(() => resolveFlowSchemas([{ name: 's', from: 'ghosts', take: ['x'], fields: [] }], fieldsOf)).toThrow(expect.objectContaining({ errors: [expect.stringMatching(/derives from entity 'ghosts'/)] }));
        expect(() => resolveFlowSchemas([{ name: 's', from: 'orders', take: ['missing'], fields: [] }], fieldsOf)).toThrow(expect.objectContaining({ errors: [expect.stringMatching(/names field 'missing'/)] }));
    });
});
