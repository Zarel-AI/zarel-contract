// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { parse as parseYaml } from 'yaml';
import { ContractSemanticSchema, SemanticEntitySchema, SemanticFieldSchema } from '../../src/parser/semantic-schemas.js';

describe('ContractSemanticSchema (spec-039 T029)', () => {
    it('accepts a complete canonical-locale file', () => {
        const input = {
            entities: {
                invoices: {
                    label: 'Invoice',
                    description: 'Customer-facing invoice',
                    fields: {
                        status: {
                            label: 'Status',
                            description: 'Current state',
                            values: { draft: 'Draft', sent: 'Sent' },
                            transitions: {
                                'draft->sent': { label: 'Send', description: 'Mark sent' },
                            },
                        },
                    },
                },
            },
            roles: { billing_admin: { label: 'Billing Administrator', description: 'Manages invoices' } },
        };

        const result = ContractSemanticSchema.safeParse(input);
        expect(result.success).toBe(true);
    });

    it('accepts a sparse non-canonical-locale file with only some keys', () => {
        const input = {
            entities: {
                invoices: { label: 'Factura' },
            },
        };

        const result = ContractSemanticSchema.safeParse(input);
        expect(result.success).toBe(true);
    });

    it('rejects unknown top-level keys (strict)', () => {
        const result = ContractSemanticSchema.safeParse({ unknown_top_level: {} });
        expect(result.success).toBe(false);
    });

    it('rejects unknown keys inside entity block (strict)', () => {
        const result = SemanticEntitySchema.safeParse({
            label: 'X',
            unknown_inside: true,
        });
        expect(result.success).toBe(false);
    });

    it('rejects empty label strings', () => {
        const result = SemanticEntitySchema.safeParse({ label: '' });
        expect(result.success).toBe(false);
    });

    it('rejects malformed transition keys (must match <from>-><to>)', () => {
        const result = SemanticFieldSchema.safeParse({
            label: 'Status',
            transitions: {
                'not-valid': { label: 'X' },
            },
        });
        expect(result.success).toBe(false);
    });

    // The regex this replaced admitted all three, and each read back as another pair —
    // `open` → `_closed`, `a` → `b` with `c` dropped, and an empty `from`.
    it.each(['open_->closed', 'a->b->c', '->closed', 'open_x->closed_', '1a->b', 'Open->closed', 'open__closed'])(
        'rejects a transition key with no single <from>-><to> reading: %s',
        (key) => {
            const result = SemanticFieldSchema.safeParse({ transitions: { [key]: { label: 'X' } } });
            expect(result.success).toBe(false);
        },
    );

    // `values.requested` and `states.requested` are one `enum_value` row, so the pair is one label twice.
    it('rejects a slot declared under both values and states, naming both', () => {
        const result = SemanticFieldSchema.safeParse({
            values: { requested: 'Requested', active: 'Active' },
            states: { requested: 'Requested' },
        });
        expect(result.success).toBe(false);
        if (result.success) return;
        expect(result.error.issues).toHaveLength(1);
        expect(result.error.issues[0]?.path).toEqual(['states', 'requested']);
        expect(result.error.issues[0]?.message).toContain('values.requested');
        expect(result.error.issues[0]?.message).toContain('states.requested');
    });

    // The shape of the two generated stop-loss contracts that answered 500 (PG 21000) on publish, cut from their
    // `contract.i18n.en.yaml`: the YAML repeats no key, and the duplicate was one slot named under both blocks.
    it('refuses the generated stop-loss status block that made publish answer 500', () => {
        const input = parseYaml(`
entities:
  stop_loss_orders:
    fields:
      status:
        label: Status
        values: { requested: Requested, active: Active }
        states: { requested: Requested, active: Active }
        transitions:
          requested->active: { label: Activate }
`);
        const result = ContractSemanticSchema.safeParse(input);
        expect(result.success).toBe(false);
        if (result.success) return;
        expect(result.error.issues.map((i) => i.path.join('.'))).toEqual([
            'entities.stop_loss_orders.fields.status.states.requested',
            'entities.stop_loss_orders.fields.status.states.active',
        ]);
    });

    it('accepts values and states that name different slots', () => {
        expect(SemanticFieldSchema.safeParse({ values: { a: 'A' }, states: { b: 'B' } }).success).toBe(true);
    });

    it('accepts valid transition keys', () => {
        const result = SemanticFieldSchema.safeParse({
            label: 'Status',
            transitions: {
                'draft->sent': { label: 'Send' },
            },
        });
        expect(result.success).toBe(true);
    });

    it('accepts authorization tree with description-only leaves', () => {
        const input = {
            authorization: {
                spec: {
                    authorization: {
                        policies: {
                            platform_admin__read: { description: 'Read auth config' },
                        },
                    },
                },
                runtime: {
                    entities: {
                        invoices: { policies: { billing_admin__create: { description: 'Create invoices' } } },
                    },
                },
            },
        };
        const result = ContractSemanticSchema.safeParse(input);
        expect(result.success).toBe(true);
    });

    it('rejects an unknown locale leaf shape (e.g., label on authorization policy)', () => {
        const result = ContractSemanticSchema.safeParse({
            authorization: {
                spec: {
                    authorization: {
                        policies: {
                            platform_admin__read: { label: 'not allowed here' },
                        },
                    },
                },
            },
        });
        expect(result.success).toBe(false);
    });

    it('accepts mcp_servers with allowed_tools description-only blocks', () => {
        const input = {
            mcp_servers: {
                billing: {
                    label: 'Billing MCP',
                    allowed_tools: {
                        list_invoices: { description: 'List invoices' },
                    },
                },
            },
        };
        const result = ContractSemanticSchema.safeParse(input);
        expect(result.success).toBe(true);
    });

    it('labels each identity upstream\'s sign-in button under identity.upstreams, and a block without its label is refused', () => {
        expect(ContractSemanticSchema.safeParse({ identity: { upstreams: { google: { label: 'Google' } } } }).success).toBe(true);
        expect(ContractSemanticSchema.safeParse({ identity: { upstreams: { google: {} } } }).success).toBe(false);
        expect(ContractSemanticSchema.safeParse({ identity: { upstreams: { google: { label: '  ' } } } }).success).toBe(false);
        expect(ContractSemanticSchema.safeParse({ identity: { upstreams: { google: { label: 'Google', description: 'x' } } } }).success).toBe(false);
        expect(ContractSemanticSchema.safeParse({ identity: { recovery: {} } }).success).toBe(false);
    });
});
