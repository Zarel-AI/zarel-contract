// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Unit tests for TenantToolCatalogSchema (ADR-0081 §5 / task T003).
 *
 * Covers: clean catalog acceptance + two crafted collision cases
 * (CRUD-vs-CRUD and CRUD-vs-state-machine).
 */

import type { z } from 'zod';
import {
    TenantToolCatalogSchema,
    TransitionToolDescriptorSchema,
} from '../src/schemas/tool-catalog';

type TenantToolCatalog = z.input<typeof TenantToolCatalogSchema>;
type TransitionToolDescriptor = z.input<typeof TransitionToolDescriptorSchema>;

function cleanDescriptor(entity: string, field: string): TransitionToolDescriptor {
    return {
        entity_name: entity,
        field_name: field,
        request_tool_name: `request_${entity}_${field}_transition`,
        list_pending_tool_name: `list_${entity}_${field}_pending_approval_requests`,
        target_states: ['approved', 'rejected'],
        transitions: [
            { from: 'pending', to: 'approved', roles: ['credit_analyst'] },
            { from: 'pending', to: 'rejected', roles: ['credit_analyst'] },
        ],
        roles_union: ['credit_analyst'],
        visible_to_public: false,
        visible_to_owner: false,
        inspect: false,
    };
}

describe('TenantToolCatalogSchema — V1 collision detection (T003)', () => {
    it('accepts a clean catalog with entity-CRUD and state-machine tools that do not collide', () => {
        const catalog: TenantToolCatalog = {
            tenant_name: 'fintech-credit',
            entities: [
                {
                    name: 'limit_requests',
                    label: 'Limit Requests',
                    actions: [
                        { action: 'read', roles: ['credit_analyst'] },
                        { action: 'list', roles: ['credit_analyst'] },
                        { action: 'update', roles: ['credit_analyst'] },
                    ],
                    fields: [{ name: 'status', type: 'enum', required: true }],
                },
            ],
            transitions: [cleanDescriptor('limit_requests', 'status')],
        };

        const result = TenantToolCatalogSchema.safeParse(catalog);
        expect(result.success).toBe(true);
    });

    it('rejects CRUD-vs-CRUD duplication when the same entity name is declared twice', () => {
        const catalog: TenantToolCatalog = {
            tenant_name: 'duplicate-entities',
            entities: [
                // `list` is declared, not inferred: `read` no longer confers it
                // (`authorization` §3), and this case asserts that BOTH duplicated names are
                // reported — so the fixture has to grant both verbs for there to be two.
                {
                    name: 'tickets',
                    label: 'Tickets',
                    actions: [{ action: 'read', roles: ['admin'] }, { action: 'list', roles: ['admin'] }],
                    fields: [],
                },
                {
                    name: 'tickets',
                    label: 'Tickets (shadow)',
                    actions: [{ action: 'read', roles: ['admin'] }, { action: 'list', roles: ['admin'] }],
                    fields: [],
                },
            ],
            transitions: [],
        };

        const result = TenantToolCatalogSchema.safeParse(catalog);
        expect(result.success).toBe(false);
        if (result.success) return;

        const messages = result.error.issues.map((i) => i.message);
        expect(messages.some((m) => m.includes('get_tickets'))).toBe(true);
        expect(messages.some((m) => m.includes('list_tickets'))).toBe(true);
        expect(messages.every((m) => m.includes('entity-crud:tickets'))).toBe(true);
    });

    it('rejects CRUD-vs-state-machine collisions and names both sources', () => {
        const catalog: TenantToolCatalog = {
            tenant_name: 'crud-vs-sm',
            entities: [
                {
                    name: 'foo_status',
                    label: 'Foo Status',
                    actions: [{ action: 'list', roles: ['admin'] }],
                    fields: [],
                },
            ],
            transitions: [
                {
                    entity_name: 'foo',
                    field_name: 'status',
                    request_tool_name: 'request_foo_status_transition',
                    list_pending_tool_name: 'list_foo_status',
                    target_states: ['approved'],
                    transitions: [{ from: 'pending', to: 'approved', roles: ['admin'] }],
                    roles_union: ['admin'],
                    visible_to_public: false,
                    visible_to_owner: false,
                    inspect: false,
                },
            ],
        };

        const result = TenantToolCatalogSchema.safeParse(catalog);
        expect(result.success).toBe(false);
        if (result.success) return;

        const messages = result.error.issues.map((i) => i.message);
        expect(messages.some((m) =>
            m.includes('list_foo_status')
            && m.includes('entity-crud:foo_status')
            && m.includes('state-machine:foo.status'),
        )).toBe(true);
    });
});
