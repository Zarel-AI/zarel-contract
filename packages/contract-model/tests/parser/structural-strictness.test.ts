// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * spec-039 T030 — Parser strictness tests for FR-002.
 *
 * The structural plane must reject inline semantic carriers (`label`,
 * `description`) at every layer. Semantic content is exclusively owned by
 * the sibling `*.i18n.<locale>.yaml` files.
 *
 * If you find yourself adding `label` / `description` back to one of the
 * structural schemas, the right fix is to extend the semantic-side splitter
 * + schemas instead — never to relax these checks.
 */

import {
    EntitySchema,
    FieldSchema,
    RoleSchema,
    SystemContractSchema,
    EventRuleSchema,
    McpToolDeclarationSchema,
    FlowDefinitionSchema,
    ActionDefinitionSchema,
    MetadataSchema,
} from '../../src/parser';

function expectUnrecognizedKey(result: { success: boolean; error?: { issues: Array<{ code: string; keys?: string[] }> } }, key: string): void {
    expect(result.success).toBe(false);
    if (result.success) return;
    const hit = result.error!.issues.find(i => i.code === 'unrecognized_keys' && (i.keys ?? []).includes(key));
    expect(hit).toBeDefined();
}

describe('spec-039 T030 — structural schemas reject inline label/description (FR-002)', () => {
    describe('EntitySchema', () => {
        it('rejects entity-level `label`', () => {
            expectUnrecognizedKey(EntitySchema.safeParse({
                name: 'tickets',
                label: 'Tickets',
                fields: [],
            }), 'label');
        });

        it('rejects entity-level `description`', () => {
            expectUnrecognizedKey(EntitySchema.safeParse({
                name: 'tickets',
                description: 'desc',
                fields: [],
            }), 'description');
        });

        it('accepts the canonical structural shape', () => {
            const result = EntitySchema.safeParse({
                name: 'tickets',
                fields: [],
            });
            expect(result.success).toBe(true);
        });
    });

    describe('FieldSchema', () => {
        it('rejects field-level `label`', () => {
            expectUnrecognizedKey(FieldSchema.safeParse({
                name: 'title',
                type: 'string',
                label: 'Title',
            }), 'label');
        });

        it('rejects field-level `description`', () => {
            expectUnrecognizedKey(FieldSchema.safeParse({
                name: 'title',
                type: 'string',
                description: 'desc',
            }), 'description');
        });
    });

    describe('RoleSchema', () => {
        it('rejects role `label`', () => {
            expectUnrecognizedKey(RoleSchema.safeParse({
                name: 'admin',
                label: 'Admin',
            }), 'label');
        });

        it('rejects role `description`', () => {
            expectUnrecognizedKey(RoleSchema.safeParse({
                name: 'admin',
                description: 'Administrator',
            }), 'description');
        });
    });

    describe('MetadataSchema (tenant)', () => {
        it('rejects tenant metadata.`label`', () => {
            expectUnrecognizedKey(MetadataSchema.safeParse({
                name: 'support',
                label: 'Support',
            }), 'label');
        });
    });

    describe('ActionDefinitionSchema', () => {
        it('rejects action `description`', () => {
            expectUnrecognizedKey(ActionDefinitionSchema.safeParse({
                name: 'create_ticket',
                entity: 'tickets',
                type: 'create',
                description: 'Creates a ticket',
            }), 'description');
        });
    });

    describe('FlowDefinitionSchema', () => {
        it('rejects flow `description`', () => {
            const result = FlowDefinitionSchema.safeParse({
                name: 'order_flow',
                description: 'Handles orders',
                trigger: { type: 'conversational', intent: 'order', confidence_threshold: 0.5, entry_instruction: 'x' },
                steps: [{
                    name: 's', capability: 'c', input: {},
                }],
            });
            expectUnrecognizedKey(result, 'description');
        });
    });

    describe('McpToolDeclarationSchema', () => {
        // T023 keeps `description` as optional (transitional). Strict-mode
        // rejection lands when the splitter covers mcp_servers/allowed_tools
        // semantics end-to-end. For now we just verify that `label` (never a
        // structural carrier) is rejected.
        it('rejects mcp tool `label`', () => {
            expectUnrecognizedKey(McpToolDeclarationSchema.safeParse({
                name: 'create_charge',
                label: 'Create Charge',
            }), 'label');
        });
    });

    describe('EventRuleSchema (record.created variant)', () => {
        it('rejects event rule `label`', () => {
            const result = EventRuleSchema.safeParse({
                name: 'order.created',
                on: 'record.created',
                entity: 'orders',
                do: [{ type: 'webhook', emit: 'order_created', payload: { include: ['id'] } }],
                label: 'Order Created',
            });
            expectUnrecognizedKey(result, 'label');
        });
    });

    describe('SystemContractSchema (top-level)', () => {
        it('rejects an entire contract that inlines label/description at the entity', () => {
            const result = SystemContractSchema.safeParse({
                spec_version: '1.0',
                metadata: { name: 'demo' },
                roles: [],
                entities: [{
                    name: 'tickets',
                    label: 'Tickets',
                    fields: [],
                }],
            });
            expect(result.success).toBe(false);
        });

        it('accepts a clean structural-only contract', () => {
            const result = SystemContractSchema.safeParse({
                spec_version: '1.0',
                metadata: { name: 'demo' },
                roles: [{ name: 'admin' }],
                entities: [{
                    name: 'tickets',
                    fields: [{ name: 'id', type: 'string' }],
                }],
            });
            if (!result.success) {
                throw new Error(`expected clean parse, got: ${JSON.stringify(result.error.issues, null, 2)}`);
            }
        });
    });
});
