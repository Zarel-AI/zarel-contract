// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * T-2-7 — superRefine natural-key uniqueness invariants in contract-schema.ts
 *
 * Validates the three name-uniqueness rules added in ADR-0077 / FR-2:
 *   1. constraints[].name is unique per tenant
 *   2. events.rules[].name is unique per tenant
 *   3. flows[].on_completion[].name is unique per flow
 */

import { SystemContractSchema } from '../src/parser/contract-schema';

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
            ],
        }],
        ...overrides,
    };
}

describe('SystemContractSchema natural-key uniqueness (T-2-7)', () => {
    describe('constraints[].name unique per tenant', () => {
        it('accepts distinct constraint names', () => {
            const contract = minimalContract({
                constraints: [
                    { name: 'privacy_masking', type: 'compliance', rule: 'audit_trail' },
                    { name: 'audit_full', type: 'compliance', rule: 'audit_trail' },
                ],
            });
            expect(SystemContractSchema.safeParse(contract).success).toBe(true);
        });

        it('rejects duplicate constraint names', () => {
            const contract = minimalContract({
                constraints: [
                    { name: 'privacy_masking', type: 'compliance', rule: 'audit_trail' },
                    { name: 'privacy_masking', type: 'compliance', rule: 'audit_trail' },
                ],
            });
            const result = SystemContractSchema.safeParse(contract);
            expect(result.success).toBe(false);
            if (!result.success) {
                const issue = result.error.issues.find(i => i.path[0] === 'constraints');
                expect(issue).toBeDefined();
                expect(issue?.message).toMatch(/Duplicate constraint name 'privacy_masking'/);
            }
        });
    });

    describe('events.rules[].name unique per tenant', () => {
        it('accepts distinct rule names', () => {
            const contract = minimalContract({
                events: {
                    rules: [
                        { name: 'ticket_created', on: 'record.created', entity: 'tickets', do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id'] } }] },
                        { name: 'ticket_deleted', on: 'record.deleted', entity: 'tickets', do: [{ type: 'webhook', emit: 'ticket.deleted', payload: { include: ['id'] } }] },
                    ],
                },
            });
            expect(SystemContractSchema.safeParse(contract).success).toBe(true);
        });

        it('rejects duplicate rule names across variants', () => {
            const contract = minimalContract({
                events: {
                    rules: [
                        { name: 'ticket_event', on: 'record.created', entity: 'tickets', do: [{ type: 'webhook', emit: 'ticket.created', payload: { include: ['id'] } }] },
                        { name: 'ticket_event', on: 'record.deleted', entity: 'tickets', do: [{ type: 'webhook', emit: 'ticket.deleted', payload: { include: ['id'] } }] },
                    ],
                },
            });
            const result = SystemContractSchema.safeParse(contract);
            expect(result.success).toBe(false);
            if (!result.success) {
                const issue = result.error.issues.find(i => i.path.includes('rules'));
                expect(issue).toBeDefined();
                expect(issue?.message).toMatch(/Duplicate event rule name 'ticket_event'/);
            }
        });
    });

    describe('flows[].on_completion[].name unique per flow', () => {
        it('accepts same on_completion name across different flows', () => {
            const contract = minimalContract({
                capabilities: [
                    { type: 'llm', name: 'cap1', config: { prompt_template: 'x' } },
                ],
                flows: [
                    {
                        name: 'flow_one',
                        trigger: { type: 'headless' },
                        steps: [{ name: 's1', capability: 'cap1', input: { a: '1' } }],
                        on_completion: [{ name: 'confirmation' }],
                    },
                    {
                        name: 'flow_two',
                        trigger: { type: 'headless' },
                        steps: [{ name: 's1', capability: 'cap1', input: { a: '1' } }],
                        on_completion: [{ name: 'confirmation' }],
                    },
                ],
            });
            expect(SystemContractSchema.safeParse(contract).success).toBe(true);
        });

        it('rejects duplicate on_completion names within a single flow', () => {
            const contract = minimalContract({
                capabilities: [
                    { type: 'llm', name: 'cap1', config: { prompt_template: 'x' } },
                ],
                flows: [{
                    name: 'the_flow',
                    trigger: { type: 'headless' },
                    steps: [{ name: 's1', capability: 'cap1', input: { a: '1' } }],
                    on_completion: [
                        { name: 'step', condition: 'a' },
                        { name: 'step', condition: 'b' },
                    ],
                }],
            });
            const result = SystemContractSchema.safeParse(contract);
            expect(result.success).toBe(false);
            if (!result.success) {
                const issue = result.error.issues.find(i => i.path.includes('on_completion'));
                expect(issue).toBeDefined();
                expect(issue?.message).toMatch(/Duplicate on_completion name 'step' in flow 'the_flow'/);
            }
        });
    });
});

describe('constraints[].applies_to must RESOLVE to a declared capability', () => {
    // `applies_to` holds capability names, and both enforcers match them exactly: the audit-trail
    // verifier reports an unresolvable name as *not applicable* and the masking decorator never
    // matches it. So a rename that misses the constraint turns a privacy control AND a `strict`
    // compliance control off, silently, while the row still reads `enforcement: strict`.
    const withCaps = (constraints: unknown): Record<string, unknown> => minimalContract({
        capabilities: [
            { name: 'classify_issue', type: 'llm', config: { prompt_template: 'classify {{x}}' } },
            { name: 'log_execution', type: 'observability', config: { captures: ['ticket_id'] } },
        ],
        constraints,
    });

    it('accepts names that resolve', () => {
        const result = SystemContractSchema.safeParse(withCaps([
            { name: 'privacy_masking', type: 'compliance', rule: 'audit_trail', applies_to: ['classify_issue', 'log_execution'] },
        ]));
        expect(result.success).toBe(true);
    });

    it('rejects a name that does not, and says which one', () => {
        // The rename case: the capability became `classify_ticket` and the constraint was not updated.
        const result = SystemContractSchema.safeParse(withCaps([
            { name: 'privacy_masking', type: 'compliance', rule: 'audit_trail', applies_to: ['classify_ticket'] },
        ]));
        expect(result.success).toBe(false);
        if (result.success) return;
        const issue = result.error.issues.find(i => i.path.includes('applies_to'));
        expect(issue).toBeDefined();
        expect(issue?.message).toMatch(/applies_to 'classify_ticket', which is not declared as a capability/);
        expect(issue?.path).toEqual(['constraints', 0, 'applies_to', 0]);
    });

    it('lets an audit-trail constraint name an action a step runs', () => {
        const result = SystemContractSchema.safeParse(minimalContract({
            actions: [{ name: 'create_ticket', entity: 'tickets', type: 'create' }],
            constraints: [{ name: 'c', type: 'compliance', rule: 'audit_trail', applies_to: ['create_ticket'] }],
        }));
        expect(result.success).toBe(true);
    });

    it('points at the OFFENDING index, not always the first', () => {
        const result = SystemContractSchema.safeParse(withCaps([
            { name: 'privacy_masking', type: 'compliance', rule: 'audit_trail', applies_to: ['classify_issue', 'ghost'] },
        ]));
        expect(result.success).toBe(false);
        if (result.success) return;
        const issue = result.error.issues.find(i => i.path.includes('applies_to'));
        expect(issue?.path).toEqual(['constraints', 0, 'applies_to', 1]);
    });

    it('a constraint with no applies_to is untouched', () => {
        const result = SystemContractSchema.safeParse(withCaps([
            { name: 'audit_full', type: 'compliance', rule: 'audit_trail' },
        ]));
        expect(result.success).toBe(true);
    });
});
