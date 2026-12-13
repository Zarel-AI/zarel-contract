// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0085 / FR-017: action-hygiene warning tests.
 */

import { checkActionHygiene } from '../src/parser/contract-validator-action-hygiene';
import type { SystemContract } from '../src/parser/contract-schema';

function makeContract(overrides: Partial<SystemContract> = {}): SystemContract {
    return {
        spec_version: '1.0' as never,
        metadata: { name: 'test-tenant' } as never,
        roles: [] as never,
        entities: [] as never,
        ...overrides,
    } as SystemContract;
}

describe('checkActionHygiene (ADR-0085 / FR-017)', () => {
    it('emits a warning when entity_exists precondition is covered by a foreign-key reference', () => {
        const c = makeContract({
            entities: [
                { name: 'menu_items', label: 'Menu', description: '', fields: [] },
                {
                    name: 'order_items',
                    label: 'Line Item',
                    description: '',
                    fields: [{
                        name: 'menu_item',
                        type: 'reference' as never,
                        references: 'menu_items',
                    }],
                },
            ] as never,
            actions: [{
                name: 'create_order_items',
                entity: 'order_items',
                type: 'create',
                preconditions: [{
                    op: 'entity_exists',
                    entity: 'menu_items',
                }],
            }] as never,
        });
        const warnings = checkActionHygiene(c);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]!.rule).toBe('precondition-duplicates-fk');
        expect(warnings[0]!.message).toContain('create_order_items');
        expect(warnings[0]!.message).toContain('menu_items');
        expect(warnings[0]!.message).toContain('foreign-key');
    });

    it('returns no warnings for a clean action declaration', () => {
        const c = makeContract({
            entities: [{
                name: 'orders',
                label: 'Order',
                description: '',
                fields: [{ name: 'status', type: 'enum' as never, options: ['placed'] }],
            }] as never,
            actions: [{
                name: 'place_order',
                entity: 'orders',
                type: 'create',
            }] as never,
        });
        expect(checkActionHygiene(c)).toEqual([]);
    });
});
