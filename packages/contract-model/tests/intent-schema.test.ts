// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    BaseIntentSchema,
    EntityIntentSchema,
    EntityIntentTypeSchema,
    ManagementIntentSchema,
    ConversationIntentSchema,
    ActorContextSchema,
    QueryFilterSchema,
    ValidationResultSchema,
    RESERVED_INTENT_NAMESPACES,
    StateMachineIntentTypeSchema,
    StateMachinePayloadSchema,
} from '../src/schemas/intent';

describe('Intent Schemas', () => {
    describe('ActorContextSchema', () => {
        it('should validate a valid actor context', () => {
            const actor = {
                actor_id: 'user-123',
                actor_type: 'user',
                roles: ['client'],
            };

            const result = ActorContextSchema.safeParse(actor);
            expect(result.success).toBe(true);
        });

        it('should validate actor with capabilities', () => {
            const actor = {
                actor_id: 'user-123',
                actor_type: 'user',
                roles: ['client', 'technician'],
                capabilities: ['tickets:create', 'tickets:read'],
            };

            const result = ActorContextSchema.safeParse(actor);
            expect(result.success).toBe(true);
        });

        it('should reject invalid actor_type', () => {
            const actor = {
                actor_id: 'user-123',
                actor_type: 'invalid',
                roles: ['client'],
            };

            const result = ActorContextSchema.safeParse(actor);
            expect(result.success).toBe(false);
        });
    });

    describe('QueryFilterSchema', () => {
        it('should validate a simple filter', () => {
            const filter = {
                field: 'status',
                operator: 'eq',
                value: 'pending',
            };

            const result = QueryFilterSchema.safeParse(filter);
            expect(result.success).toBe(true);
        });

        it('should validate an "in" filter with array value', () => {
            const filter = {
                field: 'status',
                operator: 'in',
                value: ['pending', 'assigned'],
            };

            const result = QueryFilterSchema.safeParse(filter);
            expect(result.success).toBe(true);
        });
    });

    describe('BaseIntentSchema', () => {
        it('should validate a minimal base intent', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'entity.create',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {},
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = BaseIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });

        it('should validate intent with all optional fields', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'entity.create',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                    capabilities: ['tickets:create'],
                },
                session_id: 'session-abc',
                correlation_id: 'corr-xyz',
                timestamp: '2024-01-15T10:30:00Z',
                expires_at: '2024-01-15T11:30:00Z',
                payload: { entity_name: 'tickets' },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                    compiler_model: 'gemini-1.5-pro',
                },
            };

            const result = BaseIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });

        it('should reject intent with invalid UUID', () => {
            const intent = {
                intent_id: 'not-a-uuid',
                intent_type: 'entity.create',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {},
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = BaseIntentSchema.safeParse(intent);
            expect(result.success).toBe(false);
        });
    });

    describe('EntityIntentSchema', () => {
        it('should validate tickets.create intent', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'tickets.create',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {
                    entity_name: 'tickets',
                    data: {
                        description: 'AC broken',
                        status: 'pending',
                    },
                },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = EntityIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });

        it('should validate tickets.list intent with filters', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'tickets.list',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {
                    entity_name: 'tickets',
                    filters: [
                        { field: 'status', operator: 'neq', value: 'completed' },
                    ],
                    pagination: { limit: 10, offset: 0 },
                },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = EntityIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });

        it('should reject invalid intent_type', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'tickets.invalid',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {
                    entity_name: 'tickets',
                },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = EntityIntentSchema.safeParse(intent);
            expect(result.success).toBe(false);
        });

        it('should reject reserved namespace entity names', () => {
            for (const reserved of RESERVED_INTENT_NAMESPACES) {
                const result = EntityIntentTypeSchema.safeParse(`${reserved}.create`);
                expect(result.success).toBe(false);
            }
        });

        it('should accept non-reserved entity names', () => {
            for (const name of ['orders', 'menu_items', 'users', 'credit_accounts']) {
                const result = EntityIntentTypeSchema.safeParse(`${name}.create`);
                expect(result.success).toBe(true);
            }
        });
    });

    describe('ManagementIntentSchema', () => {
        it('should validate entity.create management intent', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'entity.create',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'admin-1',
                    actor_type: 'user',
                    roles: ['admin'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {
                    entity_name: 'tickets',
                    label: 'Support Tickets',
                },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = ManagementIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });

        // Spec 4 (NG-005a) QI-E: the closed enum extension stays a single source of
        // truth — new types validate, unknown types reject, role/roles reserved.
        const baseIntent = {
            intent_id: '550e8400-e29b-41d4-a716-446655440000',
            version: '1.0.0',
            tenant_name: 'tenant-support',
            actor: { actor_id: 'admin-1', actor_type: 'user', roles: ['admin'] },
            timestamp: '2024-01-15T10:30:00Z',
            source: { origin: 'party', channel_name: 'desk', compiler: 'direct' },
        };

        it('should validate entity.add_transition with a transition payload', () => {
            const result = ManagementIntentSchema.safeParse({
                ...baseIntent,
                intent_type: 'entity.add_transition',
                payload: {
                    entity_name: 'tickets',
                    field_name: 'status',
                    transition: { name: 'open->escalated', requires_reason: true },
                },
            });
            expect(result.success).toBe(true);
        });

        it('should validate entity.update_transition and entity.delete_transition', () => {
            for (const intent_type of ['entity.update_transition', 'entity.delete_transition']) {
                const result = ManagementIntentSchema.safeParse({
                    ...baseIntent,
                    intent_type,
                    payload: { entity_name: 'tickets', field_name: 'status', transition: { name: 'open->escalated' } },
                });
                expect(result.success).toBe(true);
            }
        });

        it('should validate role.create and role.update with a role payload', () => {
            for (const intent_type of ['role.create', 'role.update']) {
                const result = ManagementIntentSchema.safeParse({
                    ...baseIntent,
                    intent_type,
                    payload: { role_name: 'auditor', auto_assign: false },
                });
                expect(result.success).toBe(true);
            }
        });

        it('should reject a transition rule that lacks a string condition (aligns with apply-time parser)', () => {
            const result = ManagementIntentSchema.safeParse({
                ...baseIntent,
                intent_type: 'entity.add_transition',
                payload: {
                    entity_name: 'tickets', field_name: 'status',
                    transition: { name: 'open->closed', rules: [{ when: 'x' }] },
                },
            });
            expect(result.success).toBe(false);
        });

        it('should refuse a transition `rules` key: a condition on a transition is a check', () => {
            const result = ManagementIntentSchema.safeParse({
                ...baseIntent,
                intent_type: 'entity.add_transition',
                payload: {
                    entity_name: 'tickets', field_name: 'status',
                    transition: { name: 'open->closed', rules: [{ condition: 'amount > 0', message: 'amount_must_be_positive' }] },
                },
            });
            expect(result.success).toBe(false);
        });

        it('should reject an unknown management intent type', () => {
            const result = ManagementIntentSchema.safeParse({
                ...baseIntent,
                intent_type: 'role.delete',
                payload: { role_name: 'auditor' },
            });
            expect(result.success).toBe(false);
        });

        it('should reserve the role/roles namespaces against tenant entity names', () => {
            expect(EntityIntentTypeSchema.safeParse('role.create').success).toBe(false);
            expect(EntityIntentTypeSchema.safeParse('roles.read').success).toBe(false);
        });

        // Spec 5 QI-E: the five policy.* authorization-policy intents validate with
        // their (target, role, action) payloads; an unknown policy.* rejects; the
        // `policy` namespace is reserved against tenant entity names.
        it('should validate the 5 policy.* authorization intents', () => {
            const cases: Array<[string, Record<string, unknown>]> = [
                ['policy.set_contract', { section: 'entities', role: 'editor', action: 'update' }],
                ['policy.set_runtime_entity', { name: 'tickets', role: 'support', action: 'read', fields: ['title'] }],
                ['policy.set_runtime_flow', { name: 'escalation', role: 'analyst', action: 'trigger' }],
                ['policy.set_runtime_llm_service', { name: 'summarizer', role: 'support', action: 'use' }],
                ['policy.set_contract_llm_service', { name: 'summarizer', role: 'editor', action: 'use' }],
            ];
            for (const [intent_type, payload] of cases) {
                const result = ManagementIntentSchema.safeParse({ ...baseIntent, intent_type, payload });
                expect(result.success).toBe(true);
            }
        });

        it('should reject an unknown policy.* intent type', () => {
            const result = ManagementIntentSchema.safeParse({
                ...baseIntent,
                intent_type: 'policy.remove_contract',
                payload: { section: 'entities', role: 'editor', action: 'update' },
            });
            expect(result.success).toBe(false);
        });

        it('should reserve the policy namespace against tenant entity names', () => {
            expect(EntityIntentTypeSchema.safeParse('policy.read').success).toBe(false);
            expect(RESERVED_INTENT_NAMESPACES.includes('policy')).toBe(true);
        });

        it('should validate entity.list management intent', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'entity.list',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'admin-1',
                    actor_type: 'user',
                    roles: ['admin'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {},
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = ManagementIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });
    });

    describe('ConversationIntentSchema', () => {
        it('should validate conversation.clarify intent', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'conversation.clarify',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {
                    clarification_needed: ['id'],
                    message: 'Which ticket would you like to update?',
                },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = ConversationIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });

        it('should validate conversation.confirm with pending intent', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'conversation.confirm',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {
                    message: 'Are you sure you want to delete this ticket?',
                    options: ['Yes, delete it', 'No, keep it'],
                    pending_intent: {
                        intent_type: 'entity.delete',
                        payload: { entity_name: 'tickets', id: 123 },
                    },
                },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = ConversationIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });

        it('should validate conversation.out_of_scope with suggested_actions', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'conversation.out_of_scope',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {
                    message: 'I can only help with support tickets.',
                    suggested_actions: [
                        'Create a new support ticket',
                        'Check the status of an existing ticket',
                    ],
                },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = ConversationIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
            if (result.success) {
                expect(result.data.payload.suggested_actions).toHaveLength(2);
            }
        });

        it('should validate conversation.out_of_scope without suggested_actions', () => {
            const intent = {
                intent_id: '550e8400-e29b-41d4-a716-446655440000',
                intent_type: 'conversation.out_of_scope',
                version: '1.0.0',
                tenant_name: 'tenant-support',
                actor: {
                    actor_id: 'user-123',
                    actor_type: 'user',
                    roles: ['client'],
                },
                timestamp: '2024-01-15T10:30:00Z',
                payload: {
                    message: 'That is outside my domain.',
                },
                source: {
                    origin: 'party',
                    channel_name: 'desk',
                    compiler: 'direct',
                },
            };

            const result = ConversationIntentSchema.safeParse(intent);
            expect(result.success).toBe(true);
        });
    });

    describe('ValidationResultSchema', () => {
        it('should validate a successful validation result', () => {
            const result = {
                valid: true,
                intent: {
                    intent_id: '550e8400-e29b-41d4-a716-446655440000',
                    intent_type: 'entity.create',
                    version: '1.0.0',
                    tenant_name: 'tenant-support',
                    actor: {
                        actor_id: 'user-123',
                        actor_type: 'user',
                        roles: ['client'],
                    },
                    timestamp: '2024-01-15T10:30:00Z',
                    payload: {},
                    source: {
                        origin: 'party',
                        channel_name: 'desk',
                        compiler: 'direct',
                    },
                },
            };

            const parsed = ValidationResultSchema.safeParse(result);
            expect(parsed.success).toBe(true);
        });

        it('should validate a failed validation result with errors', () => {
            const result = {
                valid: false,
                errors: [
                    {
                        code: 'INVALID_ENTITY',
                        field: 'payload.entity_name',
                        message: 'Entity "unknown" does not exist',
                        suggestion: 'Available entities: tickets, users',
                    },
                ],
            };

            const parsed = ValidationResultSchema.safeParse(result);
            expect(parsed.success).toBe(true);
        });
    });

    // `regulatory.md` §3: an approval is a person's direct act on an authenticated surface, so no
    // intent the model proposes decides one. The model may list what is pending; nothing more.
    describe('no intent decides an approval request', () => {
        it('has no decision intent type', () => {
            expect(StateMachineIntentTypeSchema.safeParse('state_machine.resolve_approval_request').success).toBe(false);
            expect(StateMachineIntentTypeSchema.safeParse('state_machine.list_pending_approval_requests').success).toBe(true);
        });

        it('a state-machine payload carries no decision', () => {
            const payload = StateMachinePayloadSchema.parse({
                decision: 'approved', decision_notes: 'ok', approval_request_id: '00000000-0000-4000-8000-000000000000', input_data: { role: 'approver' },
            });
            expect(payload).toEqual({ input_data: { role: 'approver' } });
        });
    });
});
