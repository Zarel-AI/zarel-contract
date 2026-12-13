// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { EntitySchema, SystemContractSchema } from '../src/parser';
import { convertContractEntitiesFromYAML } from '../src/serializer-yaml-import';

describe('EntitySchema entity-level checks (write-time business invariants)', () => {
    const baseEntity = (checks: unknown): Record<string, unknown> => ({
        name: 'agents',
        fields: [{ name: 'client', type: 'reference', references: 'clients' }],
        checks,
    });

    it('accepts a single-expression rule', () => {
        const result = EntitySchema.safeParse(baseEntity([
            { name: 'client_agent_capacity', on: [{ kind: 'verb', verb: 'create' }], expression: 'client.has_agent_capacity == true', message: 'plan_agent_limit_reached' },
        ]));
        expect(result.success).toBe(true);
    });

    it('accepts an optional details map (label -> expression)', () => {
        const result = EntitySchema.safeParse(baseEntity([
            { name: 'cap', on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'update' }], expression: 'client.has_agent_capacity == true', message: 'm', details: [{ label: 'cap', expression: 'client.max_agents' }] },
        ]));
        expect(result.success).toBe(true);
    });

    it('QI-005: rejects a typed-family rule (a `type` key fails .strict parse)', () => {
        const result = EntitySchema.safeParse(baseEntity([
            { name: 'r', type: 'expression', on: [{ kind: 'verb', verb: 'create' }], expression: 'client.has_agent_capacity == true', message: 'm' },
        ]));
        expect(result.success).toBe(false);
    });

    it('rejects duplicate rule names within an entity', () => {
        const result = EntitySchema.safeParse(baseEntity([
            { name: 'dup', on: [{ kind: 'verb', verb: 'create' }], expression: '1 == 1', message: 'm' },
            { name: 'dup', on: [{ kind: 'verb', verb: 'update' }], expression: '1 == 1', message: 'm' },
        ]));
        expect(result.success).toBe(false);
    });

    it('rejects an empty `on` set', () => {
        const result = EntitySchema.safeParse(baseEntity([
            { name: 'r', on: [], expression: '1 == 1', message: 'm' },
        ]));
        expect(result.success).toBe(false);
    });

    it('refuses the retired `confirmation` and `approval` blocks: the go-ahead is `approved_by`', () => {
        for (const retired of [{ confirmation: true }, { approval: { quorum: 1 } }]) {
            const result = EntitySchema.safeParse(baseEntity([{ name: 'confirm_it', on: [{ kind: 'verb', verb: 'create' }], message: 'm', ...retired }]));
            expect(result.success).toBe(false);
        }
    });

    it('still rejects confirm_roles on a non-confirm check', () => {
        const result = EntitySchema.safeParse(baseEntity([
            { name: 'deny_it', on: [{ kind: 'verb', verb: 'create' }], confirm_roles: ['admin'], message: 'm' },
        ]));
        expect(result.success).toBe(false);
    });

    it('round-trips checks through YAML import (carried onto EntityWithDetails)', () => {
        const contract = SystemContractSchema.parse({
            spec_version: '1.0',
            metadata: { name: 'accounts' },
            roles: [],
            entities: [baseEntity([
                { name: 'cap', on: [{ kind: 'verb', verb: 'create' }], expression: 'client.has_agent_capacity == true', message: 'm', details: [{ label: 'cap', expression: 'client.max_agents' }] },
            ])],
        });
        const [entity] = convertContractEntitiesFromYAML(contract, 'tester');
        // `effect` is defaulted at parse (the closed control vocabulary), so an
        // un-annotated check round-trips as the explicit `deny` it always meant.
        // `on` is the stored trigger: the authored `{ kind: verb, verb: create }` is the bare verb the domain holds.
        expect(entity.checks).toEqual([
            { name: 'cap', on: ['create'], expression: 'client.has_agent_capacity == true', message: 'm', details: [{ label: 'cap', expression: 'client.max_agents' }] },
        ]);
    });
});

describe('EntitySchema field binding (ADR-0106)', () => {
    it('rejects a field declaring both compute and binding (recompute would bypass the binding)', () => {
        const entity = {
            name: 'payments',
            fields: [{
                name: 'amount',
                type: 'number',
                compute: { expression: '1 + 1', strategy: 'write', cache: true },
                binding: { kind: 'assert', rule: 'value <= quote.cap' },
            }],
        };
        expect(EntitySchema.safeParse(entity).success).toBe(false);
    });

    it('accepts a binding without compute', () => {
        const entity = {
            name: 'payments',
            fields: [{ name: 'recipient', type: 'string', binding: { kind: 'bind', from: 'actor.user_name' } }],
        };
        expect(EntitySchema.safeParse(entity).success).toBe(true);
    });
});

describe('EntitySchema without inline policies', () => {
    it('rejects entity with legacy policies array', () => {
        const entity = {
            name: 'tickets',
            fields: [
                { name: 'title', type: 'string', required: true },
            ],
            policies: [
                { role: 'admin', action: 'create' },
            ],
        };

        const result = EntitySchema.safeParse(entity);
        expect(result.success).toBe(false);
    });

    it('rejects system contract with legacy entities[].policies', () => {
        const contract = {
            spec_version: '1.0',
            metadata: { name: 'support' },
            roles: [
                { name: 'admin' },
            ],
            entities: [
                {
                    name: 'tickets',
                    fields: [
                        { name: 'title', type: 'string', required: true },
                    ],
                    policies: [
                        { role: 'admin', action: 'create' },
                    ],
                },
            ],
        };

        const result = SystemContractSchema.safeParse(contract);
        expect(result.success).toBe(false);
    });
});
