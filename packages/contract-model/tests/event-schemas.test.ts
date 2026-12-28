// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    EventRuleSchema,
    EventPayloadSchema,
    WebhookEffectSchema,
    FlowEffectSchema,
    EventEffectSchema,
    RecordCreatedRuleSchema,
    RecordUpdatedRuleSchema,
    RecordDeletedRuleSchema,
    StateTransitionedRuleSchema,
    SystemEventRuleSchema,
    SystemContractSchema,
    validateEventDefinitions,
    type SystemContract,
} from '../src/parser/index';

// ============================================================================
// Helpers
// ============================================================================

function minimalContract(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        metadata: { name: 'test-tenant' },
        roles: [{ name: 'admin' }],
        entities: [{
            name: 'tickets',
            fields: [
                { name: 'title', type: 'string', required: true },
                {
                    name: 'status',
                    type: 'enum',
                    options: ['open', 'closed', 'escalated'],
                    default: 'open',
                    transitions: [
                        { name: 'open->closed' },
                        { name: 'open->escalated' },
                    ],
                },
                { name: 'assigned_to', type: 'string' },
                { name: 'severity', type: 'enum', options: ['low', 'medium', 'high', 'critical'] },
            ],
        }],
        ...overrides,
    };
}

// ============================================================================
// EventPayloadSchema
// ============================================================================

describe('EventPayloadSchema', () => {
    it('accepts valid payload with include list', () => {
        const result = EventPayloadSchema.safeParse({ include: ['id', 'title', 'status'] });
        expect(result.success).toBe(true);
    });

    it('rejects empty include array', () => {
        const result = EventPayloadSchema.safeParse({ include: [] });
        expect(result.success).toBe(false);
    });

    it('rejects missing include field', () => {
        const result = EventPayloadSchema.safeParse({});
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// Effects (the `do:` list — ADR-0120 §3)
// ============================================================================

describe('WebhookEffectSchema', () => {
    it('accepts a valid webhook effect', () => {
        const result = WebhookEffectSchema.safeParse({
            type: 'webhook',
            emit: 'ticket.created',
            payload: { include: ['id', 'title'] },
        });
        expect(result.success).toBe(true);
    });

    it('rejects a webhook effect without payload', () => {
        const result = WebhookEffectSchema.safeParse({ type: 'webhook', emit: 'ticket.created' });
        expect(result.success).toBe(false);
    });
});

describe('FlowEffectSchema', () => {
    it('accepts a valid flow effect (preserve-actor)', () => {
        const result = FlowEffectSchema.safeParse({
            type: 'flow',
            start: 'provision_flow',
            payload: { user_id: '{{record.id}}' },
        });
        expect(result.success).toBe(true);
    });

    it('accepts a flow effect with an as_role', () => {
        const result = FlowEffectSchema.safeParse({
            type: 'flow',
            start: 'provision_flow',
            as_role: 'provisioner',
            payload: { user_id: '{{record.id}}' },
        });
        expect(result.success).toBe(true);
    });

    it('rejects a flow effect whose as_role is a pseudo-role', () => {
        const result = FlowEffectSchema.safeParse({
            type: 'flow',
            start: 'provision_flow',
            as_role: 'owner',
            payload: { user_id: '{{record.id}}' },
        });
        expect(result.success).toBe(false);
    });
});

describe('EventEffectSchema (discriminated union on type)', () => {
    it('discriminates webhook', () => {
        const result = EventEffectSchema.safeParse({
            type: 'webhook',
            emit: 'ticket.created',
            payload: { include: ['id'] },
        });
        expect(result.success).toBe(true);
    });

    it('discriminates flow', () => {
        const result = EventEffectSchema.safeParse({
            type: 'flow',
            start: 'provision_flow',
            payload: { user_id: '{{record.id}}' },
        });
        expect(result.success).toBe(true);
    });

    it('rejects an unknown effect type', () => {
        const result = EventEffectSchema.safeParse({ type: 'email', to: 'x@y.z' });
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// Record Rule Schemas
// ============================================================================

describe('RecordCreatedRuleSchema', () => {
    it('accepts valid record.created rule', () => {
        const result = RecordCreatedRuleSchema.safeParse({
            name: 'ticket_created',
            on: 'record.created',
            entity: 'tickets',
            do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id', 'title'] } }],
        });
        expect(result.success).toBe(true);
    });

    it('rejects wrong "on" discriminator', () => {
        const result = RecordCreatedRuleSchema.safeParse({
            name: 'ticket_created',
            on: 'record.updated',
            entity: 'tickets',
            do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(false);
    });

    it('rejects an empty do list', () => {
        const result = RecordCreatedRuleSchema.safeParse({
            name: 'ticket_created',
            on: 'record.created',
            entity: 'tickets',
            do: [],
        });
        expect(result.success).toBe(false);
    });

    // spec-035 scope expansion: event names may be dotted (`<entity>.<verb>`)
    // per the accounts-tenant seed convention. Previously rejected by
    // SlugSchema; EventNameSchema permits one or more dot-separated snake_case
    // segments. This test pins the regression and the regex shape.
    it.each([
        'environment.requested',
        'environment.updated',
        'state.transitioned_environments',
        'register_client_flow.completed',
        'environment.deleted',
        // Plain (undotted) snake_case still accepted for back-compat with the
        // EventNameSchema strict-superset of SlugSchema.
        'ticket_created',
    ])('accepts dotted rule name %p (spec-035 scope expansion)', (name) => {
        const result = RecordCreatedRuleSchema.safeParse({
            name,
            on: 'record.created',
            entity: 'tickets',
            do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(true);
    });

    it.each([
        'App.Requested',          // uppercase
        'environment .requested',         // whitespace
        '.environment.requested',         // leading dot
        'environment.requested.',         // trailing dot
        'environment..requested',         // consecutive dots
        '1environment.requested',         // leading digit
    ])('rejects malformed rule name %p', (name) => {
        const result = RecordCreatedRuleSchema.safeParse({
            name,
            on: 'record.created',
            entity: 'tickets',
            do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(false);
    });
});

describe('RecordUpdatedRuleSchema', () => {
    it('accepts record.updated with fields filter', () => {
        const result = RecordUpdatedRuleSchema.safeParse({
            name: 'ticket_updated',
            on: 'record.updated',
            entity: 'tickets',
            fields: ['status', 'assigned_to'],
            do: [{ type: 'webhook', emit: 'ticket.updated', payload: { include: ['id', 'status'] } }],
        });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.fields).toEqual(['status', 'assigned_to']);
        }
    });

    it('accepts record.updated without fields filter', () => {
        const result = RecordUpdatedRuleSchema.safeParse({
            name: 'ticket_updated',
            on: 'record.updated',
            entity: 'tickets',
            do: [{ type: 'webhook', emit: 'ticket.updated', payload: { include: ['id', 'status'] } }],
        });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.fields).toBeUndefined();
        }
    });
});

describe('RecordDeletedRuleSchema', () => {
    it('accepts valid record.deleted rule', () => {
        const result = RecordDeletedRuleSchema.safeParse({
            name: 'ticket_deleted',
            on: 'record.deleted',
            entity: 'tickets',
            do: [{ type: 'webhook', emit: 'ticket.deleted', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(true);
    });
});

// ============================================================================
// StateTransitionedRuleSchema (flattened — one rule per from→to, ADR-0120 §2)
// ============================================================================

describe('StateTransitionedRuleSchema', () => {
    it('accepts valid flattened state.transitioned rule', () => {
        const result = StateTransitionedRuleSchema.safeParse({
            name: 'tickets_status_escalated',
            on: 'state.transitioned',
            entity: 'tickets',
            field: 'status',
            from: 'open',
            to: 'escalated',
            do: [{ type: 'webhook', emit: 'ticket.escalated', payload: { include: ['id', 'assigned_to'] } }],
        });
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.from).toBe('open');
            expect(result.data.to).toBe('escalated');
        }
    });

    it('rejects an empty do list', () => {
        const result = StateTransitionedRuleSchema.safeParse({
            name: 'tickets_status_transitioned',
            on: 'state.transitioned',
            entity: 'tickets',
            field: 'status',
            from: 'open',
            to: 'closed',
            do: [],
        });
        expect(result.success).toBe(false);
    });

    it('rejects missing field', () => {
        const result = StateTransitionedRuleSchema.safeParse({
            name: 'tickets_status_transitioned',
            on: 'state.transitioned',
            entity: 'tickets',
            from: 'a',
            to: 'b',
            do: [{ type: 'webhook', emit: 'x', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(false);
    });

    it('rejects missing from/to', () => {
        const result = StateTransitionedRuleSchema.safeParse({
            name: 'tickets_status_transitioned',
            on: 'state.transitioned',
            entity: 'tickets',
            field: 'status',
            do: [{ type: 'webhook', emit: 'x', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// Flow lifecycle rules (NG-2 — collapsed into system.event)
// ============================================================================

describe('flow lifecycle rules are system.event occurrences (NG-2)', () => {
    it('models flow.completed as a system.event rule (event + condition)', () => {
        const result = SystemEventRuleSchema.safeParse({
            name: 'triage_completed',
            on: 'system.event',
            event: 'flow.completed',
            condition: 'flow == \'support_triage_flow\'',
            do: [{ type: 'webhook', emit: 'triage.completed', payload: { include: ['flow', 'decision'] } }],
        });
        expect(result.success).toBe(true);
    });

    it('the collapsed flow.completed `on:` discriminant is rejected', () => {
        const result = EventRuleSchema.safeParse({
            name: 'triage_completed',
            on: 'flow.completed',
            flow: 'support_triage_flow',
            do: [{ type: 'webhook', emit: 'triage.completed', payload: { include: ['flow'] } }],
        });
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// SystemEventRuleSchema (ADR-0131 D1 — the inbound primitive)
// ============================================================================

describe('SystemEventRuleSchema', () => {
    it('accepts a valid system.event rule (flow effect, no entity)', () => {
        const result = SystemEventRuleSchema.safeParse({
            name: 'on_provision_completed',
            on: 'system.event',
            event: 'lifecycle.provision_completed',
            do: [{
                type: 'flow',
                start: 'apply_provision_outcome',
                payload: { tenant_name: '{{event.tenant_name}}', outcome: '{{event.outcome}}' },
            }],
        });
        expect(result.success).toBe(true);
    });

    it('accepts an optional condition (bare-field over the event payload)', () => {
        const result = SystemEventRuleSchema.safeParse({
            name: 'on_provisioned_only',
            on: 'system.event',
            event: 'lifecycle.provision_completed',
            condition: 'outcome == \'provisioned\'',
            do: [{ type: 'flow', start: 'apply_provision_outcome', payload: {} }],
        });
        expect(result.success).toBe(true);
    });

    it('rejects a system.event rule missing the required event name', () => {
        const result = SystemEventRuleSchema.safeParse({
            name: 'on_x',
            on: 'system.event',
            do: [{ type: 'flow', start: 'f', payload: {} }],
        });
        expect(result.success).toBe(false);
    });

    it('rejects a stray entity field (system events are not record occurrences)', () => {
        const result = SystemEventRuleSchema.safeParse({
            name: 'on_x',
            on: 'system.event',
            event: 'lifecycle.provision_completed',
            entity: 'environments',
            do: [{ type: 'flow', start: 'f', payload: {} }],
        });
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// EventRuleSchema (discriminated union on `on`)
// ============================================================================

describe('EventRuleSchema', () => {
    it('correctly discriminates record.created', () => {
        const result = EventRuleSchema.safeParse({
            name: 'ticket_created',
            on: 'record.created',
            entity: 'tickets',
            do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(true);
    });

    it('correctly discriminates state.transitioned', () => {
        const result = EventRuleSchema.safeParse({
            name: 'tickets_status_transitioned',
            on: 'state.transitioned',
            entity: 'tickets',
            field: 'status',
            from: 'a',
            to: 'b',
            do: [{ type: 'webhook', emit: 'x', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(true);
    });

    it('correctly discriminates system.event (ADR-0131)', () => {
        const result = EventRuleSchema.safeParse({
            name: 'on_provision_completed',
            on: 'system.event',
            event: 'lifecycle.provision_completed',
            do: [{ type: 'flow', start: 'apply_provision_outcome', payload: { tenant_name: '{{event.tenant_name}}' } }],
        });
        expect(result.success).toBe(true);
    });

    it('rejects unknown "on" type', () => {
        const result = EventRuleSchema.safeParse({
            name: 'unknown',
            on: 'unknown.type',
            entity: 'tickets',
            do: [{ type: 'webhook', emit: 'test', payload: { include: ['id'] } }],
        });
        expect(result.success).toBe(false);
    });
});

// ============================================================================
// SystemContractSchema integration
// ============================================================================

describe('SystemContractSchema with events', () => {
    it('accepts contract with events.rules', () => {
        const contract = minimalContract({
            events: {
                rules: [
                    {
                        name: 'ticket_created',
                        on: 'record.created',
                        entity: 'tickets',
                        do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id', 'title'] } }],
                    },
                ],
            },
        });
        const result = SystemContractSchema.safeParse(contract);
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.events?.rules).toHaveLength(1);
        }
    });

    // `events.delivery` declared a retry policy and an envelope nothing read (§9b): webhook retry
    // is the platform's. The key is gone, and the section is strict, so it is refused.
    it('refuses events.delivery', () => {
        const result = SystemContractSchema.safeParse(minimalContract({
            events: { delivery: { mode: 'webhook', retry: { max_attempts: 3 } } },
        }));
        expect(result.success).toBe(false);
    });

    it('accepts contract without events section', () => {
        const contract = minimalContract();
        const result = SystemContractSchema.safeParse(contract);
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.events).toBeUndefined();
        }
    });

    it('accepts contract with multiple rule types', () => {
        const contract = minimalContract({
            flows: [{
                name: 'triage_flow',
                trigger: { type: 'conversational', intent: 'user needs triage assistance' },
                steps: [{ name: 's1', capability: 'cap1', input: { a: '{{trigger.a}}' } }],
            }],
            capabilities: [
                { type: 'validation', name: 'cap1', config: { schema_ref: 's1' } },
            ],
            schemas: [{ name: 's1', fields: [{ name: 'a', type: 'string' }] }],
            events: {
                rules: [
                    {
                        name: 'ticket_created',
                        on: 'record.created',
                        entity: 'tickets',
                        do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id'] } }],
                    },
                    {
                        name: 'ticket_updated',
                        on: 'record.updated',
                        entity: 'tickets',
                        fields: ['status'],
                        do: [{ type: 'webhook', emit: 'ticket.updated', payload: { include: ['id', 'status'] } }],
                    },
                    {
                        name: 'tickets_status_transitioned',
                        on: 'state.transitioned',
                        entity: 'tickets',
                        field: 'status',
                        from: 'open',
                        to: 'escalated',
                        do: [{ type: 'webhook', emit: 'ticket.escalated', payload: { include: ['id'] } }],
                    },
                    {
                        name: 'triage_completed',
                        on: 'system.event',
                        event: 'flow.completed',
                        condition: 'flow == \'triage_flow\'',
                        do: [{ type: 'webhook', emit: 'triage.completed', payload: { include: ['flow'] } }],
                    },
                    {
                        name: 'triage_failed',
                        on: 'system.event',
                        event: 'flow.failed',
                        condition: 'flow == \'triage_flow\'',
                        do: [{ type: 'webhook', emit: 'triage.failed', payload: { include: ['error'] } }],
                    },
                ],
            },
        });
        const result = SystemContractSchema.safeParse(contract);
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.events?.rules).toHaveLength(5);
        }
    });
});

// ============================================================================
// Cross-reference validation (validateEventDefinitions)
// ============================================================================

describe('validateEventDefinitions', () => {
    it('passes for valid event rules', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [
                    {
                        name: 'ticket_created',
                        on: 'record.created',
                        entity: 'tickets',
                        do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id'] } }],
                    },
                ],
            },
        }));
        expect(() => validateEventDefinitions(contract)).not.toThrow();
    });

    it('throws for unknown entity reference in record.created', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'order_created',
                    on: 'record.created',
                    entity: 'orders',
                    do: [{ type: 'webhook', emit: 'order.created', payload: { include: ['id'] } }],
                }],
            },
        }));
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/events\.rules\[0\]\.entity \(event rule 'order_created'\): 'orders' does not resolve in 'entities'/)]) }));
    });

    it('throws for unknown entity reference in record.updated', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'nonexistent_updated',
                    on: 'record.updated',
                    entity: 'nonexistent',
                    do: [{ type: 'webhook', emit: 'x.updated', payload: { include: ['id'] } }],
                }],
            },
        }));
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/events\.rules\[0\]\.entity \(event rule 'nonexistent_updated'\): 'nonexistent' does not resolve in 'entities'/)]) }));
    });

    it('throws for unknown entity reference in state.transitioned', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'orders_status_transitioned',
                    on: 'state.transitioned',
                    entity: 'orders',
                    field: 'status',
                    from: 'a',
                    to: 'b',
                    do: [{ type: 'webhook', emit: 'x', payload: { include: ['id'] } }],
                }],
            },
        }));
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/events\.rules\[0\]\.entity \(event rule 'orders_status_transitioned'\): 'orders' does not resolve in 'entities'/)]) }));
    });

    it('throws for unknown field in state.transitioned', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'tickets_unknown_transitioned',
                    on: 'state.transitioned',
                    entity: 'tickets',
                    field: 'nonexistent-field',
                    from: 'a',
                    to: 'b',
                    do: [{ type: 'webhook', emit: 'x', payload: { include: ['id'] } }],
                }],
            },
        }));
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/field 'nonexistent-field' does not exist/)]) }));
    });

    // A `from`/`to` the field's options do not declare published cleanly and then never matched:
    // `triggerMatchesTransition` compares it to a stored value the enum can never hold.
    function transitionRule(from: string, to: string): SystemContract {
        return SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'tickets_status_transitioned',
                    on: 'state.transitioned',
                    entity: 'tickets',
                    field: 'status',
                    from,
                    to,
                    do: [{ type: 'webhook', emit: 'x', payload: { include: ['id'] } }],
                }],
            },
        }));
    }

    it('throws for a state.transitioned `to` the field does not declare', () => {
        expect(() => validateEventDefinitions(transitionRule('open', 'clsoed'))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Event rule 'tickets_status_transitioned' \(state\.transitioned\): to 'clsoed' is not an option of 'tickets\.status'/)]) }));
    });

    it('throws for a state.transitioned `from` the field does not declare', () => {
        expect(() => validateEventDefinitions(transitionRule('opened', 'closed'))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Event rule 'tickets_status_transitioned' \(state\.transitioned\): from 'opened' is not an option of 'tickets\.status'/)]) }));
    });

    it('accepts declared options and the "*" wildcard on either end', () => {
        expect(() => validateEventDefinitions(transitionRule('open', 'closed'))).not.toThrow();
        expect(() => validateEventDefinitions(transitionRule('*', 'escalated'))).not.toThrow();
        expect(() => validateEventDefinitions(transitionRule('open', '*'))).not.toThrow();
    });

    it('throws for an unknown flow named in a flow.completed condition', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'nonexistent_flow_completed',
                    on: 'system.event',
                    event: 'flow.completed',
                    condition: 'flow == \'nonexistent-flow\'',
                    do: [{ type: 'webhook', emit: 'flow.done', payload: { include: ['flow'] } }],
                }],
            },
        }));
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/events\.rules\[0\]\.condition \(event rule 'nonexistent_flow_completed'\): 'nonexistent-flow' does not resolve in 'flows'/)]) }));
    });

    it('throws for an unknown flow named in a flow.failed condition', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'nonexistent_flow_failed',
                    on: 'system.event',
                    event: 'flow.failed',
                    condition: 'flow == \'nonexistent-flow\'',
                    do: [{ type: 'webhook', emit: 'flow.error', payload: { include: ['error'] } }],
                }],
            },
        }));
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/events\.rules\[0\]\.condition \(event rule 'nonexistent_flow_failed'\): 'nonexistent-flow' does not resolve in 'flows'/)]) }));
    });

    it('throws for duplicate emit names', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [
                    {
                        name: 'ticket_event_created',
                        on: 'record.created',
                        entity: 'tickets',
                        do: [{ type: 'webhook', emit: 'ticket.event', payload: { include: ['id'] } }],
                    },
                    {
                        name: 'ticket_event_deleted',
                        on: 'record.deleted',
                        entity: 'tickets',
                        do: [{ type: 'webhook', emit: 'ticket.event', payload: { include: ['id'] } }],
                    },
                ],
            },
        }));
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Duplicate event emit name 'ticket.event'/)]) }));
    });

    it('refuses a rule that starts one flow twice, since the second start would be taken for the first, and admits two rules that each start it', () => {
        const start = { type: 'flow', start: 'triage', payload: {} };
        const judged = (dos: ReadonlyArray<ReadonlyArray<unknown>>): (() => void) => {
            const contract = SystemContractSchema.parse(minimalContract({
                flows: [{ name: 'triage', trigger: { type: 'headless' }, steps: [{ name: 'say', action: 'respond_to_user', input: {} }] }],
                events: { rules: dos.map((effects, i) => ({ name: `rule_${i}`, on: 'record.created', entity: 'tickets', do: effects })) },
            }));
            return () => validateEventDefinitions(contract);
        };
        expect(judged([[start, { ...start, payload: { region: 'b' } }]])).toThrow(expect.objectContaining({ errors: [expect.stringMatching(/'rule_0' starts flow 'triage' twice/)] }));
        expect(judged([[start], [start]])).not.toThrow();
    });

    it('throws for duplicate emit names across rules', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            events: {
                rules: [
                    {
                        name: 'ticket_escalated_created',
                        on: 'record.created',
                        entity: 'tickets',
                        do: [{ type: 'webhook', emit: 'ticket.escalated', payload: { include: ['id'] } }],
                    },
                    {
                        name: 'tickets_status_transitioned',
                        on: 'state.transitioned',
                        entity: 'tickets',
                        field: 'status',
                        from: 'open',
                        to: 'escalated',
                        do: [{ type: 'webhook', emit: 'ticket.escalated', payload: { include: ['id'] } }],
                    },
                ],
            },
        }));
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Duplicate event emit name 'ticket.escalated'/)]) }));
    });

    it('does nothing when events section is absent', () => {
        const contract = SystemContractSchema.parse(minimalContract());
        expect(() => validateEventDefinitions(contract)).not.toThrow();
    });

    it('validates flow events with existing flows', () => {
        const contract = SystemContractSchema.parse(minimalContract({
            schemas: [{ name: 's1', fields: [{ name: 'a', type: 'string' }] }],
            capabilities: [
                { type: 'validation', name: 'cap1', config: { schema_ref: 's1' } },
            ],
            flows: [{
                name: 'triage_flow',
                trigger: { type: 'conversational', intent: 'user needs triage assistance' },
                steps: [{ name: 's1', capability: 'cap1', input: { a: '{{trigger.a}}' } }],
            }],
            events: {
                rules: [{
                    name: 'triage_done',
                    on: 'system.event',
                    event: 'flow.completed',
                    condition: 'flow == \'triage_flow\'',
                    do: [{ type: 'webhook', emit: 'triage.done', payload: { include: ['flow'] } }],
                }],
            },
        }));
        expect(() => validateEventDefinitions(contract)).not.toThrow();
    });
});

// ============================================================================
// An approval rule selects with exactly one of `field` and `verb`
// ============================================================================

describe('approval rules select a kind explicitly — `field` XOR `verb`', () => {
    function approvalRule(on: 'approval.requested' | 'approval.expired', rule: Record<string, unknown>): SystemContract {
        return SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'notify_approvers',
                    on,
                    entity: 'tickets',
                    do: [{ type: 'webhook', emit: 'approval.held', payload: { include: ['approval_request_id', 'link'] } }],
                    ...rule,
                }],
            },
        }));
    }

    it.each(['approval.requested', 'approval.expired'] as const)('%s publishes with a `verb` selector — no field needed', (on) => {
        expect(() => validateEventDefinitions(approvalRule(on, { verb: 'update' }))).not.toThrow();
    });

    it.each(['approval.requested', 'approval.expired'] as const)('%s refuses BOTH selectors, and NEITHER', (on) => {
        expect(() => approvalRule(on, { field: 'status', verb: 'update' })).toThrow(/exactly one of `field` \(transition requests\) or `verb` \(write requests\)/);
        expect(() => approvalRule(on, {})).toThrow(/exactly one of `field`/);
    });

    it('refuses `from`/`to` beside a `verb` — a write has no transition', () => {
        expect(() => approvalRule('approval.requested', { verb: 'update', to: 'closed' })).toThrow(/a `verb` rule selects writes, which have no transition/);
    });

    it('refuses a verb outside the write floor\'s three', () => {
        expect(() => approvalRule('approval.requested', { verb: 'upsert' })).toThrow();
    });

    it('a `verb` rule\'s webhook may carry `verb` and `guards`, and not a transition\'s keys', () => {
        expect(() => validateEventDefinitions(approvalRule('approval.requested', {
            verb: 'update',
            do: [{ type: 'webhook', emit: 'approval.held', payload: { include: ['approval_request_id', 'id', 'verb', 'guards', 'required_roles', 'reminder'] } }],
        }))).not.toThrow();
        expect(() => validateEventDefinitions(approvalRule('approval.requested', {
            verb: 'update',
            do: [{ type: 'webhook', emit: 'approval.held', payload: { include: ['field'] } }],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/includes 'field', which a update approval request does not carry/)]) }));
    });

    it('a held CREATE has no record, so its rule may not include `id`', () => {
        expect(() => validateEventDefinitions(approvalRule('approval.requested', {
            verb: 'create',
            do: [{ type: 'webhook', emit: 'approval.held', payload: { include: ['id'] } }],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/includes 'id', which a create approval request does not carry/)]) }));
    });

    it('an expiry\'s `verb` rule carries `expired_at` and never `reminder`', () => {
        expect(() => validateEventDefinitions(approvalRule('approval.expired', {
            verb: 'delete',
            do: [{ type: 'webhook', emit: 'approval.held', payload: { include: ['expired_at', 'verb'] } }],
        }))).not.toThrow();
        expect(() => validateEventDefinitions(approvalRule('approval.expired', {
            verb: 'delete',
            do: [{ type: 'webhook', emit: 'approval.held', payload: { include: ['reminder'] } }],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/includes 'reminder'/)]) }));
    });
});

// ============================================================================
// `on: approval.requested`
// ============================================================================

describe('approval.requested rules', () => {
    function requestedRule(rule: Record<string, unknown>): SystemContract {
        return SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'notify_approvers',
                    on: 'approval.requested',
                    entity: 'tickets',
                    field: 'status',
                    do: [{ type: 'webhook', emit: 'approval.requested', payload: { include: ['approval_request_id', 'link', 'required_roles'] } }],
                    ...rule,
                }],
            },
        }));
    }

    it('publishes on a state field, narrowed or not', () => {
        expect(() => validateEventDefinitions(requestedRule({}))).not.toThrow();
        expect(() => validateEventDefinitions(requestedRule({ from: 'open', to: 'escalated' }))).not.toThrow();
    });

    it('refuses a condition at parse — the REST door raises without reading the record', () => {
        expect(() => requestedRule({ condition: 'severity == \'high\'' })).toThrow(/Unrecognized key.*condition/);
    });

    it('refuses a field that runs no state machine — no request is ever raised on it', () => {
        expect(() => validateEventDefinitions(requestedRule({ field: 'severity' })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'tickets\.severity' declares no transitions/)]) }));
        expect(() => validateEventDefinitions(requestedRule({ field: 'nope' })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'tickets\.nope' does not exist/)]) }));
    });

    it('refuses a from/to the field does not declare', () => {
        expect(() => validateEventDefinitions(requestedRule({ to: 'clsoed' })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/to 'clsoed' is not an option of 'tickets\.status'/)]) }));
    });

    it('refuses a webhook key an approval request does not carry, naming what it may include', () => {
        expect(() => validateEventDefinitions(requestedRule({
            do: [{ type: 'webhook', emit: 'approval.requested', payload: { include: ['approval_request_id', 'title'] } }],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/includes 'title', which an approval request on a transition does not carry\. It may include: approval_request_id, id, entity/)]) }));
    });

    it('refuses a flow effect — its data is the request, so {{record.*}} would not mean what it says', () => {
        // Built past the parser, with the flow declared, so the refusal reached is THIS clause and
        // not the flow-name resolution the parser runs first.
        const parsed = requestedRule({});
        const contract = {
            ...parsed,
            flows: [{ name: 'some_flow', trigger: { type: 'headless' }, steps: [{ name: 's', capability: 'c', input: {} }] }],
            events: { rules: [{ ...parsed.events!.rules![0]!, do: [{ type: 'flow', start: 'some_flow', payload: { id: '{{record.id}}' } }] }] },
        } as never;
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/takes webhook effects only/)]) }));
    });

    it('is one of the discriminated rule kinds', () => {
        expect(EventRuleSchema.safeParse({
            name: 'n', on: 'approval.requested', entity: 'tickets', field: 'status',
            do: [{ type: 'webhook', emit: 'x', payload: { include: ['link'] } }],
        }).success).toBe(true);
    });
});

// ============================================================================
// `on: approval.expired`
// ============================================================================

describe('approval.expired rules', () => {
    function expiredRule(rule: Record<string, unknown>): SystemContract {
        return SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'escalate_expiry',
                    on: 'approval.expired',
                    entity: 'tickets',
                    field: 'status',
                    do: [{ type: 'webhook', emit: 'approval.expired', payload: { include: ['approval_request_id', 'expired_at', 'link'] } }],
                    ...rule,
                }],
            },
        }));
    }

    it('publishes on a state field, narrowed or not, carrying `expired_at`', () => {
        expect(() => validateEventDefinitions(expiredRule({}))).not.toThrow();
        expect(() => validateEventDefinitions(expiredRule({ from: 'open', to: 'escalated' }))).not.toThrow();
    });

    it('`expired_at` is ITS vocabulary — an approval.requested webhook may not carry it', () => {
        expect(() => validateEventDefinitions(SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'notify_approvers', on: 'approval.requested', entity: 'tickets', field: 'status',
                    do: [{ type: 'webhook', emit: 'approval.requested', payload: { include: ['expired_at'] } }],
                }],
            },
        })))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/\(approval\.requested\): webhook 'approval\.requested' includes 'expired_at'/)]) }));
    });

    it('`reminder` belongs to the pending request\'s announcements: an approval.requested include, never an expiry\'s', () => {
        expect(() => validateEventDefinitions(SystemContractSchema.parse(minimalContract({
            events: {
                rules: [{
                    name: 'notify_approvers', on: 'approval.requested', entity: 'tickets', field: 'status',
                    do: [{ type: 'webhook', emit: 'approval.requested', payload: { include: ['approval_request_id', 'reminder'] } }],
                }],
            },
        })))).not.toThrow();
        expect(() => validateEventDefinitions(expiredRule({
            do: [{ type: 'webhook', emit: 'approval.expired', payload: { include: ['reminder'] } }],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/\(approval\.expired\): webhook 'approval\.expired' includes 'reminder'/)]) }));
    });

    it('refuses a condition at parse — the clock closes a request without reading the record', () => {
        expect(() => expiredRule({ condition: 'severity == \'high\'' })).toThrow(/Unrecognized key.*condition/);
    });

    it('refuses a field that runs no state machine, and a from/to the field does not declare', () => {
        expect(() => validateEventDefinitions(expiredRule({ field: 'severity' })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/\(approval\.expired\): 'tickets\.severity' declares no transitions/)]) }));
        expect(() => validateEventDefinitions(expiredRule({ to: 'clsoed' })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/\(approval\.expired\): to 'clsoed' is not an option of 'tickets\.status'/)]) }));
    });

    it('refuses `reason`: free text a person typed never rides an occurrence, whose row holds it in the clear (ADR-0153 Amendment 8)', () => {
        expect(() => validateEventDefinitions(expiredRule({
            do: [{ type: 'webhook', emit: 'approval.expired', payload: { include: ['reason'] } }],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/includes 'reason'/)]) }));
    });

    it('refuses a key an expiry does not carry, naming its own vocabulary', () => {
        expect(() => validateEventDefinitions(expiredRule({
            do: [{ type: 'webhook', emit: 'approval.expired', payload: { include: ['resolved_by'] } }],
        }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/includes 'resolved_by', which an approval request on a transition does not carry\. It may include: .*required_roles, link, expired_at\./)]) }));
    });

    it('refuses a flow effect, as approval.requested does', () => {
        const parsed = expiredRule({});
        const contract = {
            ...parsed,
            flows: [{ name: 'some_flow', trigger: { type: 'headless' }, steps: [{ name: 's', capability: 'c', input: {} }] }],
            events: { rules: [{ ...parsed.events!.rules![0]!, do: [{ type: 'flow', start: 'some_flow', payload: {} }] }] },
        } as never;
        expect(() => validateEventDefinitions(contract)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/\(approval\.expired\): starts flow 'some_flow'.*webhook effects only/)]) }));
    });

    it('resolves its entity like every record-scoped kind', () => {
        expect(() => validateEventDefinitions(expiredRule({ entity: 'nope' }))).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/nope/)]) }));
    });
});

describe('RecordDueRuleSchema', () => {
    const base = {
        on: 'record.due', name: 'reminder', entity: 'tickets', field: 'due_at', offset: '-PT24H',
        do: [{ type: 'webhook', emit: 'ticket.reminder', payload: { include: ['title'] } }],
    };

    it('takes an entity, a field, a signed fixed-length offset, a boolean field and effects', () => {
        expect(EventRuleSchema.safeParse(base).success).toBe(true);
        expect(EventRuleSchema.safeParse({ ...base, offset: 'PT1H', when: 'is_open' }).success).toBe(true);
        expect(EventRuleSchema.safeParse({ ...base, offset: '+P1D' }).success).toBe(true);
    });

    it.each(['', '-', 'PT0S', '-PT0S', 'P1M', '-P1Y', '24H', '--PT1H', 'PT1.5H', '-P0000000000000001D'])('refuses the offset %j', (offset) => {
        expect(EventRuleSchema.safeParse({ ...base, offset }).success).toBe(false);
    });

    it('requires as_role on a flow effect: a due moment has no actor, as a schedule slot has none', () => {
        const flow = (as_role?: string): Record<string, unknown> => ({ ...base, do: [{ type: 'flow', start: 'remind', ...(as_role ? { as_role } : {}), payload: {} }] });
        const without = EventRuleSchema.safeParse(flow());
        expect(without.success).toBe(false);
        if (!without.success) expect(without.error.issues.map((i) => i.message).join()).toMatch(/started by a due record must declare 'as_role'/);
        expect(EventRuleSchema.safeParse(flow('system_runner')).success).toBe(true);
    });

    it('requires field and offset where it follows no schedule, and takes no actor_is', () => {
        const { field: _f, ...noField } = base;
        const { offset: _o, ...noOffset } = base;
        expect(EventRuleSchema.safeParse(noField).success).toBe(false);
        expect(EventRuleSchema.safeParse(noOffset).success).toBe(false);
        expect(EventRuleSchema.safeParse({ ...base, actor_is: 'owner' }).success).toBe(false);
    });
});

// A record is due by a moment of its own or by every slot of a schedule, exactly one of the two.
describe('RecordDueRuleSchema: a rule that follows a schedule', () => {
    const base = {
        on: 'record.due', name: 'rent', entity: 'leases', schedule: 'daily',
        do: [{ type: 'flow', start: 'charge', as_role: 'system_runner', payload: { due_date: '{{event.slot_date}}', lease_id: '{{record.id}}' } }],
    };
    const messagesOf = (rule: Record<string, unknown>): string => {
        const parsed = EventRuleSchema.safeParse(rule);
        return parsed.success ? '' : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    };

    it('takes a schedule in place of field and offset, and reads the slot in its payload', () => {
        expect(messagesOf(base)).toBe('');
        expect(messagesOf({ ...base, when: 'is_rent_due' })).toBe('');
    });

    it.each([{ field: 'due_at' }, { offset: 'PT1H' }, { field: 'due_at', offset: 'PT1H' }])('refuses a schedule beside %j', (moment) => {
        expect(messagesOf({ ...base, ...moment })).toMatch(/due by its `schedule` or by `field` and `offset`, not both/);
    });

    it('refuses a rule that says neither', () => {
        const { schedule: _s, ...neither } = base;
        expect(messagesOf(neither)).toMatch(/names when each record is due/);
    });

    it('refuses a payload key no slot carries', () => {
        expect(messagesOf({ ...base, do: [{ ...base.do[0], payload: { x: '{{event.month}}' } }] })).toMatch(/do\.0\.payload\.x: '\{\{event\.month\}\}' is not something a slot carries: it has schedule, slot,/);
    });

    it('refuses the slot in a rule due at a moment of the record, where it would read nothing', () => {
        const { schedule: _s, ...rest } = base;
        const moment = { ...rest, field: 'due_at', offset: 'PT1H' };
        expect(messagesOf(moment)).toMatch(/reads the slot of a schedule, and this rule follows none/);
    });

    it('still requires as_role on a flow: a slot has no actor', () => {
        expect(messagesOf({ ...base, do: [{ type: 'flow', start: 'charge', payload: {} }] })).toMatch(/must declare 'as_role'/);
    });
});

describe('validateEventDefinitions: record.due', () => {
    it('refuses a schedule nothing declares, and takes one that is declared', () => {
        const contract = (schedules: unknown[]): SystemContract => SystemContractSchema.parse(minimalContract({
            timezone: 'UTC', schedules,
            entities: [{ name: 'tickets', fields: [{ name: 'title', type: 'string', required: true }] }],
            events: { rules: [{ name: 'digest', on: 'record.due', entity: 'tickets', schedule: 'daily', do: [{ type: 'webhook', emit: 'ticket.digest', payload: { include: ['id'] } }] }] },
        }));
        expect(() => validateEventDefinitions(contract([{ name: 'daily', cron: '0 9 * * *' }]))).not.toThrow();
        expect(() => validateEventDefinitions(contract([{ name: 'weekly', cron: '0 9 * * 1' }])))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'daily' does not resolve in 'schedules'/)]) }));
    });

    const contractWith = (field: Record<string, unknown>, rule: Record<string, unknown> = {}): SystemContract => SystemContractSchema.parse(minimalContract({
        entities: [{ name: 'tickets', fields: [{ name: 'title', type: 'string', required: true }, field] }],
        events: { rules: [{
            name: 'reminder', on: 'record.due', entity: 'tickets', field: 'due_at', offset: '-PT24H',
            do: [{ type: 'webhook', emit: 'ticket.reminder', payload: { include: ['id'] } }], ...rule,
        }] },
    }));

    it.each(['datetime', 'date'])('passes over a stored %s field', (type) => {
        expect(() => validateEventDefinitions(contractWith({ name: 'due_at', type }))).not.toThrow();
    });

    it('refuses an unknown entity', () => {
        expect(() => validateEventDefinitions(contractWith({ name: 'due_at', type: 'datetime' }, { entity: 'orders' })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/'orders' does not resolve in 'entities'/)]) }));
    });

    it('refuses a personal field: a due row holds the instant in the clear and would outlive the erasure', () => {
        expect(() => validateEventDefinitions(contractWith({ name: 'due_at', type: 'datetime', personal: true })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/is `personal`.*outlive its erasure/)]) }));
    });

    it('refuses a missing field, a field that is not a date or a datetime, and a read-strategy one', () => {
        for (const field of [{ name: 'other', type: 'datetime' }, { name: 'due_at', type: 'string' }, { name: 'due_at', type: 'time' }]) {
            expect(() => validateEventDefinitions(contractWith(field)))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Event rule 'reminder' \(record\.due\): .*'tickets\.due_at'/)]) }));
        }
        expect(() => validateEventDefinitions(contractWith({ name: 'due_at', type: 'datetime', compute: { expression: 'now()', strategy: 'read' } })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/never stored/)]) }));
    });
});
