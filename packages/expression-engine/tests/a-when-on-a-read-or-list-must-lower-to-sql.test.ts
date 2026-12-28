// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A records grant's `when: <field>` on `read` or `list` is compiled to SQL that filters a list, so the field must be one SQL
 * evaluates for every row; on `create`, `update` and `delete` it is judged on one record in memory, so any field goes.
 */
import { judgeContractExpressions, lowerComputedValue, type ValidatableEntity } from '../src';

const ORDERS = {
    name: 'orders',
    fields: [
        { name: 'driver', type: 'reference', references: 'users' },
        { name: 'qty', type: 'number' },
        { name: 'paid', type: 'boolean' },
        { name: 'is_my_delivery', type: 'boolean', compute: { expression: 'driver == actor', strategy: 'read', cache: false } },
        { name: 'shouty', type: 'boolean', compute: { expression: 'abs(qty) > 1', strategy: 'read', cache: false } },
    ],
} as unknown as ValidatableEntity;

const grant = (action: string, when: string): never => [{ role: 'driver', grants: [{ on: 'records/orders', actions: [{ [action]: { when } }] }] }] as never;
const errorsOf = (action: string, when: string): readonly string[] =>
    judgeContractExpressions({ entities: [ORDERS] as never, authorization: grant(action, when) }, [ORDERS], {} as never).errors;

describe('a when on a read or list lowers to SQL', () => {
    it.each(['read', 'list'])('admits a stored boolean and a computed one SQL evaluates on %s', (action) => {
        expect(errorsOf(action, 'paid')).toEqual([]);
        expect(errorsOf(action, 'is_my_delivery')).toEqual([]);
    });

    it.each(['read', 'list'])('refuses a field SQL cannot evaluate on %s', (action) => {
        expect(errorsOf(action, 'shouty').join('\n')).toMatch(/when: shouty.*SQL cannot evaluate for every row/);
    });

    it.each(['create', 'update', 'delete'])('admits it on %s, where one record is judged in memory', (action) => {
        expect(errorsOf(action, 'shouty')).toEqual([]);
    });
});

describe('an actor-reading field lowered for one person', () => {
    it('is a computed value with the person bound as a constant', () => {
        const lowering = lowerComputedValue('is_my_delivery', ORDERS, [ORDERS], { actor: 'maria@example.com' });
        expect(lowering.kind).toBe('computed');
        expect(JSON.stringify(lowering)).toContain('maria@example.com');
    });

    it('is refused for no person: nothing may read `actor` without one', () => {
        expect(lowerComputedValue('is_my_delivery', ORDERS, [ORDERS]).kind).toBe('refused');
    });
});
