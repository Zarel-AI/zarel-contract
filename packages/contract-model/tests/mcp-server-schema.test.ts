// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Schema tests for `mcp_servers` (Feature 002 / ADR-0076).
 *
 * Covers:
 *   - Leaf Zod shapes in parser/mcp-server-schemas.ts
 *   - Cross-field validators in parser/mcp-server-validators.ts
 *   - Full SystemContractSchema integration
 */

import { ACTOR_BASE, ACTOR_MEMBERS } from '@zarel-ai/expression-core';
import { ValidationError } from '@zarel-ai/core';
import {
    McpServerNamespaceSchema,
    McpServerTransportSchema,
    McpTrustLevelSchema,
    McpServerAuthSchema,
    mcpAuthPairRefusal,
    mcpServerAuthColumns,
    mcpServerAuthOf,
    McpServerDeclarationSchema,
    McpToolDeclarationSchema,
    McpToolNameSchema,
    McpToolInputSchema,
    MCP_TOOL_INPUT_TYPES,
    MCP_TOOL_OUTPUT_TYPES,
    McpToolOutputSchema,
} from '../src/parser/mcp-server-schemas';
import { FIELD_TYPE_DEFINITIONS } from '../src/field-types';
import { SystemContractSchema } from '../src/parser/contract-schema';
import { validateConfirmGuardHygiene } from '../src/parser/contract-validator-confirm-guards';
import { SUPPORTED_BINDING_SOURCES } from '../src/domain/types/binding';
import { validateContract } from '../src/parser/contract-validator';
import { mcpToolInputReferenceViolations } from '../src/parser/mcp-server-validators';
import type { SystemContract } from '../src/parser/contract-schema';

// ---------------------------------------------------------------------------
// minimal valid contract skeleton used by cross-field tests
// ---------------------------------------------------------------------------

function baseContract(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        spec_version: '1.0',
        metadata: { name: 'test-tenant' },
        roles: [],
        entities: [],
        ...overrides,
    };
}

function validServer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        namespace: 'stripe',
        transport: 'http',
        url: 'https://mcp.stripe.example.com/v1',
        auth: { as: 'tenant', type: 'bearer' },
        trust_level: 'trusted',
        timeout_ms: 15000,
        allowed_tools: [
            {
                name: 'create_charge',
                description: 'Charge a customer.',
            },
        ],
        ...overrides,
    };
}

// ---------------------------------------------------------------------------
// Leaf schemas
// ---------------------------------------------------------------------------

describe('mcp-server-schemas — leaf shapes', () => {
    describe('McpServerNamespaceSchema', () => {
        // `s` is a namespace. No authority on the column states a two-character floor, and
        // the REST doors, which judge with this same schema, store the value untrimmed.
        it.each(['stripe', 'internal_svc', 'a2', 'payments_v2', 's', 'n'.repeat(32)])('accepts %s', (v) => {
            expect(McpServerNamespaceSchema.safeParse(v).success).toBe(true);
        });
        it.each(['Stripe', '1_stripe', 'stripe.api', 'stripe-api', 'ST', '', ' stripe', 'stripe ', 'n'.repeat(33)])('rejects %j', (v) => {
            expect(McpServerNamespaceSchema.safeParse(v).success).toBe(false);
        });
        // `stripe__api` passes every other clause, so the message is what proves the reason.
        it('rejects `__`, which contract."semantics/labels".element_name refuses (ADR-0097)', () => {
            const result = McpServerNamespaceSchema.safeParse('stripe__api');
            expect(result.success).toBe(false);
            expect(result.error?.issues.map((i) => i.message)).toEqual([expect.stringContaining('reserved for state-transition encoding')]);
        });
    });

    describe('McpToolNameSchema', () => {
        // Deliberately NOT the namespace rule: a tool name is stored undelimited as a
        // `sub_name`, so `__` in it is unambiguous and refusing it would guard against nothing.
        it('accepts `__`', () => {
            expect(McpToolNameSchema.safeParse('create__charge').success).toBe(true);
        });
    });

    describe('McpServerTransportSchema', () => {
        it.each(['http', 'stdio'])('accepts %s', (v) => {
            expect(McpServerTransportSchema.safeParse(v).success).toBe(true);
        });
        it.each(['https', 'grpc', 'ws'])('rejects %s', (v) => {
            expect(McpServerTransportSchema.safeParse(v).success).toBe(false);
        });
    });

    describe('McpTrustLevelSchema', () => {
        it.each(['trusted', 'advisory', 'untrusted'])('accepts %s', (v) => {
            expect(McpTrustLevelSchema.safeParse(v).success).toBe(true);
        });
        it.each(['verified', 'none', ''])('rejects %s', (v) => {
            expect(McpTrustLevelSchema.safeParse(v).success).toBe(false);
        });
    });

    describe('McpServerAuthSchema', () => {
        it('accepts bearer auth run as the tenant', () => {
            expect(McpServerAuthSchema.safeParse({ as: 'tenant', type: 'bearer' }).success).toBe(true);
        });
        // ADR-0152 D1 (QI-1) — whom the calls run as is declared, and nothing defaults it.
        it('refuses an auth that does not say whom its calls run as', () => {
            const result = McpServerAuthSchema.safeParse({ type: 'bearer' });
            expect(result.success).toBe(false);
            expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['as']);
        });
        it.each(['user', ''])('refuses as %j', (as) => {
            expect(McpServerAuthSchema.safeParse({ as, type: 'bearer' }).success).toBe(false);
        });
        // ADR-0152 D1 (QI-1) — each `as` admits its own types and nothing else.
        it.each([
            [{ as: 'person', type: 'authorization_code', registration: 'metadata_document' }],
            [{ as: 'person', type: 'authorization_code', registration: 'pre_registered', scopes: ['accounts.read'] }],
            [{ as: 'person', type: 'token_exchange' }],
            [{ as: 'person', type: 'token_exchange', scopes: ['crm.read', 'crm.write'] }],
        ])('accepts %j', (auth) => {
            expect(McpServerAuthSchema.safeParse(auth).success).toBe(true);
        });
        // ADR-0152 D2 — how the runtime is registered as an `authorization_code` server's client is
        // declared, and nothing defaults it; no other form declares one.
        it.each([
            ['an authorization_code server with no registration', { as: 'person', type: 'authorization_code' }],
            ['an unknown registration', { as: 'person', type: 'authorization_code', registration: 'dynamic' }],
            ['a registration on a token exchange', { as: 'person', type: 'token_exchange', registration: 'metadata_document' }],
            ['scopes on a tenant-run server', { as: 'tenant', type: 'bearer', scopes: ['read'] }],
            ['an empty scope list', { as: 'person', type: 'token_exchange', scopes: [] }],
            ['a scope with a space', { as: 'person', type: 'token_exchange', scopes: ['a b'] }],
            ['a scope with a quote', { as: 'person', type: 'token_exchange', scopes: ['a"b'] }],
            ['a repeated scope', { as: 'person', type: 'token_exchange', scopes: ['read', 'read'] }],
        ])('refuses %s', (_name, auth) => {
            expect(McpServerAuthSchema.safeParse(auth).success).toBe(false);
        });
        it('stores a declaration\'s auth as four columns and reads the same auth back', () => {
            const forms = [
                { as: 'tenant', type: 'bearer' },
                { as: 'person', type: 'token_exchange' },
                { as: 'person', type: 'token_exchange', scopes: ['crm.read'] },
                { as: 'person', type: 'authorization_code', registration: 'pre_registered', scopes: ['a', 'b'] },
            ] as const;
            for (const auth of forms) expect(mcpServerAuthOf(mcpServerAuthColumns(McpServerAuthSchema.parse(auth)))).toEqual(auth);
            expect(mcpServerAuthColumns(McpServerAuthSchema.parse({ as: 'person', type: 'authorization_code', registration: 'metadata_document' })))
                .toEqual({ auth_as: 'person', auth_type: 'authorization_code', auth_registration: 'metadata_document', auth_scopes: null });
        });
        it('refuses to read back stored columns the contract does not admit', () => {
            expect(() => mcpServerAuthOf({ auth_as: 'person', auth_type: 'authorization_code', auth_registration: null, auth_scopes: null })).toThrow(/not one the contract admits/);
        });
        it.each([['person', 'bearer'], ['tenant', 'authorization_code'], ['tenant', 'token_exchange']])('refuses as %s with type %s', (as, type) => {
            const result = McpServerAuthSchema.safeParse({ as, type });
            expect(result.success).toBe(false);
            expect(result.error?.issues.map((i) => i.path.join('.'))).toEqual(['type']);
        });
        it('names, for the REST door, which types a refused pair\'s `as` takes', () => {
            expect(mcpAuthPairRefusal('person', 'bearer')).toBe('auth type \'bearer\' is not one a server run as \'person\' takes: \'authorization_code\' or \'token_exchange\'');
            expect(mcpAuthPairRefusal('tenant', 'bearer')).toBeNull();
            expect(mcpAuthPairRefusal('person', 'token_exchange')).toBeNull();
        });
        it('refuses a whole server declaration whose auth names no `as`', () => {
            expect(McpServerDeclarationSchema.safeParse(validServer({ auth: { type: 'bearer' } })).success).toBe(false);
        });
        // A declaration names no credential. `ref` named a variable of the runtime's own
        // environment, which any tenant's contract could name and send to a URL of its choosing.
        it('rejects a credential reference on the declaration', () => {
            expect(McpServerAuthSchema.safeParse({ as: 'tenant', type: 'bearer', ref: 'ZAREL_EXT_MCP_OTHER_TENANT' }).success).toBe(false);
        });
        it.each(['env_var', 'oauth'])('rejects auth type %s', (type) => {
            expect(McpServerAuthSchema.safeParse({ as: 'tenant', type }).success).toBe(false);
        });
    });

    describe('McpToolDeclarationSchema', () => {
        it('accepts a minimal tool', () => {
            expect(McpToolDeclarationSchema.safeParse({
                name: 'ping',
                description: 'Ping.',
            }).success).toBe(true);
        });
        it('rejects empty description', () => {
            expect(McpToolDeclarationSchema.safeParse({
                name: 'ping',
                description: '',
            }).success).toBe(false);
        });
    });

    describe('McpServerDeclarationSchema', () => {
        it('accepts a valid http server', () => {
            expect(McpServerDeclarationSchema.safeParse(validServer()).success).toBe(true);
        });
        it('rejects empty allowed_tools', () => {
            expect(McpServerDeclarationSchema.safeParse(validServer({ allowed_tools: [] })).success).toBe(false);
        });
        it('applies trust_level default = untrusted when omitted', () => {
            const { trust_level: _omit, ...withoutTrust } = validServer();
            const parsed = McpServerDeclarationSchema.parse(withoutTrust);
            expect(parsed.trust_level).toBe('untrusted');
        });
        it('applies timeout_ms default = 30000 when omitted', () => {
            const { timeout_ms: _omit, ...withoutTimeout } = validServer();
            const parsed = McpServerDeclarationSchema.parse(withoutTimeout);
            expect(parsed.timeout_ms).toBe(30000);
        });
        it('rejects unknown fields (.strict)', () => {
            expect(McpServerDeclarationSchema.safeParse({ ...validServer(), surprise: 'x' }).success).toBe(false);
        });
    });
});

// ---------------------------------------------------------------------------
// Cross-field validators (via SystemContractSchema)
// ---------------------------------------------------------------------------

describe('mcp-server cross-field validation', () => {
    it('accepts a contract with no mcp_servers (backward compat)', () => {
        const result = SystemContractSchema.safeParse(baseContract());
        expect(result.success).toBe(true);
    });

    it('accepts a contract with a single well-formed server', () => {
        const result = SystemContractSchema.safeParse(baseContract({
            mcp_servers: [validServer()],
        }));
        expect(result.success).toBe(true);
    });

    // The leaf test holds the schema; this holds that a CONTRACT's namespace is judged by it.
    it('rejects a server namespace containing `__`, naming the encoding `__` is reserved for', () => {
        const result = SystemContractSchema.safeParse(baseContract({
            mcp_servers: [validServer({ namespace: 'stripe__api' })],
        }));
        expect(result.success).toBe(false);
        expect(result.error?.issues.some((i) =>
            i.path.join('.').endsWith('namespace') && i.message.includes('reserved for state-transition encoding'))).toBe(true);
    });

    it('rejects namespace that collides with an entity name', () => {
        const result = SystemContractSchema.safeParse(baseContract({
            entities: [{
                name: 'stripe',

                fields: [{ name: 'f', type: 'string' }],
            }],
            roles: [{ name: 'admin' }],
            mcp_servers: [validServer()],
        }));
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues.some((i) =>
                i.path.join('.').includes('namespace') && i.message.includes('collides with entity'),
            )).toBe(true);
        }
    });

    it('rejects duplicate namespaces across servers', () => {
        const result = SystemContractSchema.safeParse(baseContract({
            mcp_servers: [
                validServer(),
                validServer({
                    // same namespace, different other fields
                    url: 'https://b.example.com',
                    allowed_tools: [{ name: 'other', description: 'x' }],
                }),
            ],
        }));
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues.some((i) => i.message.includes('already declared'))).toBe(true);
        }
    });

    it('rejects duplicate tool names within a single server', () => {
        const result = SystemContractSchema.safeParse(baseContract({
            mcp_servers: [
                validServer({
                    allowed_tools: [
                        { name: 'dup', description: 'first' },
                        { name: 'dup', description: 'second' },
                    ],
                }),
            ],
        }));
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues.some((i) => i.message.includes('tool name \'dup\' is already declared'))).toBe(true);
        }
    });

    it('rejects http transport with no url', () => {
        const { url: _omit, ...noUrl } = validServer();
        const result = SystemContractSchema.safeParse(baseContract({
            mcp_servers: [noUrl],
        }));
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues.some((i) => i.message.includes('transport=\'http\' requires a \'url\' field'))).toBe(true);
        }
    });

    // Who may call a tool is an `mcp/<namespace>/<tool>` grant. The field it replaces was a
    // parallel authorization list nothing enforced; the tool schema is `.strict()`, so it is refused.
    it('refuses `capabilities_required`, which the grant family replaced', () => {
        const result = McpToolDeclarationSchema.safeParse({ name: 'ping', capabilities_required: ['stripe:ping'] });
        expect(result.success).toBe(false);
    });

    const grantOn = (on: string, actions: unknown[] = [{ execute: {} }]): Record<string, unknown> => ({
        roles: [{ name: 'billing_admin' }],
        authorization: [{ role: 'billing_admin', grants: [{ on, actions }] }],
    });

    it('accepts an `execute` grant on a tool the document declares', () => {
        const result = SystemContractSchema.safeParse(baseContract({
            ...grantOn('mcp/stripe/create_charge'),
            mcp_servers: [validServer()],
        }));
        if (!result.success) throw new Error(`parse failed: ${JSON.stringify(result.error.issues, null, 2)}`);
    });

    it.each([
        ['an undeclared tool of a declared server', 'mcp/stripe/refund', 'stripe/refund'],
        ['a tool of an undeclared server', 'mcp/paypal/create_charge', 'paypal/create_charge'],
    ])('refuses a grant on %s, naming the grant and the tools that exist', (_label, on, name) => {
        const result = SystemContractSchema.safeParse(baseContract({ ...grantOn(on), mcp_servers: [validServer()] }));
        expect(result.success).toBe(false);
        if (result.success) return;
        const issue = result.error.issues.find((i) => i.path.join('.') === 'authorization.0.grants.0.on');
        expect(issue?.message).toContain(`'${name}' does not resolve in 'mcp_servers[].allowed_tools'`);
        expect(issue?.message).toContain('stripe/create_charge');
    });

    // A document that omits `mcp_servers` keeps the tools already stored, which a parse cannot see,
    // so the reference is not judged here; the publish judges it against the live tools.
    it('leaves a grant unjudged when the document declares no `mcp_servers`', () => {
        expect(SystemContractSchema.safeParse(baseContract(grantOn('mcp/stripe/create_charge'))).success).toBe(true);
    });

    it.each(['mcp/stripe', 'mcp/stripe/', 'mcp/stripe/create_charge/extra', 'mcp//create_charge'])(
        'refuses `%s`, which names no single tool',
        (on) => {
            const result = SystemContractSchema.safeParse(baseContract({ ...grantOn(on), mcp_servers: [validServer()] }));
            expect(result.success).toBe(false);
        },
    );

    // D9: a tool call names no row, so `owner` would grant nothing and is refused; `public` is
    // honoured like any other role (authorization.md §6).
    it('refuses an `mcp` grant to `owner`, saying why, and accepts one to `public`', () => {
        const asRole = (role: string): ReturnType<typeof SystemContractSchema.safeParse> => SystemContractSchema.safeParse(baseContract({
            authorization: [{ role, grants: [{ on: 'mcp/stripe/create_charge', actions: [{ execute: {} }] }] }],
            mcp_servers: [validServer()],
        }));
        const owner = asRole('owner');
        expect(owner.success).toBe(false);
        if (owner.success) return;
        expect(owner.error.issues.map((i) => i.message)).toContain(
            '"execute" calls a tool and names no row, which a pseudo-role ("owner") can never hold',
        );
        const pub = asRole('public');
        if (!pub.success) throw new Error(`parse failed: ${JSON.stringify(pub.error.issues, null, 2)}`);
    });

    it.each([
        ['a verb of another family', ['use']],
        ['a qualifier, which the family does not take', [{ execute: { when: { llm_providers: ['gemini'] } } }]],
    ])('refuses %s', (_label, actions) => {
        const result = SystemContractSchema.safeParse(baseContract({
            ...grantOn('mcp/stripe/create_charge', actions),
            mcp_servers: [validServer()],
        }));
        expect(result.success).toBe(false);
    });
});

// A tool's guards: an entity check's fields without `on`, judged at the floor.
describe('mcp_servers — a tool\'s `checks`', () => {
    const toolWith = (checks: unknown[]): Record<string, unknown> => validServer({
        allowed_tools: [{ name: 'create_charge', description: 'Charge a customer.', checks }],
    });

    it('accepts a guard, applying the entity check\'s defaults (`expression: true`, no go-ahead: it denies)', () => {
        const result = SystemContractSchema.safeParse(baseContract({ mcp_servers: [toolWith([{ name: 'always', message: 'always_denied' }])] }));
        if (!result.success) throw new Error(JSON.stringify(result.error.issues));
        expect(result.data.mcp_servers?.[0]?.allowed_tools[0]?.checks).toEqual([
            { name: 'always', expression: 'true', message: 'always_denied' },
        ]);
    });

    it.each([
        ['two guards by one name', [{ name: 'big', message: 'm' }, { name: 'big', message: 'm' }]],
        ['an `on`, which a tool call has no verbs for', [{ name: 'big', on: [{ kind: 'verb', verb: 'update' }], message: 'm' }]],
        ['`approvers` without `approved_by: others`', [{ name: 'big', approvers: 2, message: 'm' }]],
        ['the retired `confirmation` block', [{ name: 'big', confirmation: true, message: 'm' }]],
        ['`confirm_roles` on a `deny`', [{ name: 'big', confirm_roles: ['billing_admin'], message: 'm' }]],
        ['no `message`', [{ name: 'big' }]],
    ])('refuses %s', (_label, checks) => {
        expect(SystemContractSchema.safeParse(baseContract({ mcp_servers: [toolWith(checks)] })).success).toBe(false);
    });

    it('a guard held for signatures (`approved_by: others`) with `approvers` and a deadline parses', () => {
        const parsed = SystemContractSchema.parse(baseContract({
            roles: [{ name: 'billing_admin' }],
            authorization: [{ role: 'billing_admin', grants: [{ on: 'mcp/stripe/create_charge', actions: [{ execute: {} }] }] }],
            mcp_servers: [toolWith([{ name: 'admin_signs', approved_by: 'others', approvers: 2, approval_timeout_seconds: 3600, message: 'm' }])],
        }));
        expect(validateConfirmGuardHygiene(parsed)).toEqual([]);
        expect(parsed.mcp_servers?.[0]?.allowed_tools[0]?.checks?.[0]).toMatchObject({ approved_by: 'others', approvers: 2 });
    });
});

describe('mcp_servers — a tool\'s declared `inputs`', () => {
    const parse = (input: Record<string, unknown>): ReturnType<typeof McpToolInputSchema.safeParse> => McpToolInputSchema.safeParse(input);

    it('admits every non-referential field type, the opaque json and the record-naming reference, and nothing else', () => {
        const expected = [...FIELD_TYPE_DEFINITIONS.filter((d) => !d.referential).map((d) => d.name), 'json', 'reference'];
        expect([...MCP_TOOL_INPUT_TYPES]).toEqual(expected);
        expect(MCP_TOOL_INPUT_TYPES).not.toContain('reference[]');
    });

    it.each(['string', 'number', 'currency', 'json', 'datetime'])('parses a %s argument, optional by default', (type) => {
        const result = parse({ name: 'amount', type });
        expect(result.success).toBe(true);
        expect(result.success && result.data.required).toBe(false);
    });

    it.each(['reference[]', 'object', 'integer'])('refuses a %s argument', (type) => {
        expect(parse({ name: 'amount', type }).success).toBe(false);
    });

    it('requires options on an enum argument and refuses them on any other', () => {
        expect(parse({ name: 'kind', type: 'enum' }).success).toBe(false);
        expect(parse({ name: 'kind', type: 'enum', options: ['a', 'b'] }).success).toBe(true);
        expect(parse({ name: 'kinds', type: 'enum[]', options: ['a'] }).success).toBe(true);
        expect(parse({ name: 'kind', type: 'string', options: ['a'] }).success).toBe(false);
        expect(parse({ name: 'kind', type: 'enum', options: [] }).success).toBe(false);
    });

    it('refuses an argument name that is not a field name, and an unknown key', () => {
        expect(parse({ name: 'Amount', type: 'number' }).success).toBe(false);
        expect(parse({ name: 'amount', type: 'number', description: 'x' }).success).toBe(false);
    });

    it('a tool declares its arguments as a list under `inputs`', () => {
        const result = McpToolDeclarationSchema.safeParse({
            name: 'create_charge',
            inputs: [{ name: 'amount', type: 'currency', required: true }, { name: 'metadata', type: 'json' }],
        });
        expect(result.success).toBe(true);
    });
});

describe('mcp_servers — a tool\'s declared `outputs`', () => {
    const parse = (output: Record<string, unknown>): ReturnType<typeof McpToolOutputSchema.safeParse> => McpToolOutputSchema.safeParse(output);

    it('admits the argument types but reference, which a server\'s answer cannot name', () => {
        expect([...MCP_TOOL_OUTPUT_TYPES]).toEqual([...MCP_TOOL_INPUT_TYPES].filter((type) => type !== 'reference'));
        expect(parse({ name: 'order', type: 'reference', references: 'orders', send: 'id' }).success).toBe(false);
    });

    it('is optional by default, and an enum declares its options and no other type does', () => {
        const result = parse({ name: 'broker_order_id', type: 'string' });
        expect(result.success && result.data.required).toBe(false);
        expect(parse({ name: 'state', type: 'enum' }).success).toBe(false);
        expect(parse({ name: 'state', type: 'enum', options: ['filled'] }).success).toBe(true);
        expect(parse({ name: 'state', type: 'string', options: ['filled'] }).success).toBe(false);
    });

    it('refuses an unknown key, and two outputs of one name', () => {
        expect(parse({ name: 'id', type: 'string', binding: { kind: 'bind', from: 'actor.user_name' } }).success).toBe(false);
        const twice = McpToolDeclarationSchema.safeParse({
            name: 'place_stop',
            outputs: [{ name: 'id', type: 'string' }, { name: 'id', type: 'number' }],
        });
        expect(twice.success).toBe(false);
    });

    it('a tool declares its outputs as a list under `outputs`', () => {
        const result = McpToolDeclarationSchema.safeParse({ name: 'place_stop', outputs: [{ name: 'broker_order_id', type: 'string', required: true }] });
        expect(result.success).toBe(true);
    });
});

// ADR-0152 D5 — an argument held to the actor: `binding` (bind or assert) and `reference`.
describe('mcp_servers — an argument bound to the actor or naming a record (ADR-0152 D5)', () => {
    const parse = (input: Record<string, unknown>): ReturnType<typeof McpToolInputSchema.safeParse> => McpToolInputSchema.safeParse(input);
    const messages = (input: Record<string, unknown>): string[] => {
        const result = parse(input);
        return result.success ? [] : result.error.issues.map((i) => i.message);
    };

    it('a reference argument names its entity and the field it sends, both required', () => {
        expect(parse({ name: 'account', type: 'reference', references: 'accounts', send: 'number' }).success).toBe(true);
        expect(messages({ name: 'account', type: 'reference', send: 'number' })).toEqual(['a reference argument must declare \'references\'']);
        expect(messages({ name: 'account', type: 'reference', references: 'accounts' })).toEqual(['a reference argument must declare \'send\'']);
    });

    it('only a reference argument declares `references` or `send`', () => {
        expect(messages({ name: 'account', type: 'string', references: 'accounts' })).toEqual(['only a reference argument declares \'references\', not a string one']);
        expect(messages({ name: 'account', type: 'string', send: 'number' })).toEqual(['only a reference argument declares \'send\', not a string one']);
    });

    it.each(SUPPORTED_BINDING_SOURCES)('a string argument binds %s', (source) => {
        expect(parse({ name: 'customer', type: 'string', binding: { kind: 'bind', from: source } }).success).toBe(true);
    });

    it('a bound argument is declared string, because its source is one', () => {
        expect(messages({ name: 'customer', type: 'number', binding: { kind: 'bind', from: 'actor.user_name' } }))
            .toEqual(['an argument bound to \'actor.user_name\' is that string, so it is declared string, not number']);
    });

    it('refuses an unknown source, and a block mixing forms', () => {
        expect(parse({ name: 'customer', type: 'string', binding: { kind: 'bind', from: 'actor.roles' } }).success).toBe(false);
        expect(parse({ name: 'customer', type: 'string', binding: { kind: 'bind', from: 'actor.user_name', rule: 'value != null' } }).success).toBe(false);
    });

    it('refuses immutable: a call has no stored value for it to hold', () => {
        expect(messages({ name: 'customer', type: 'string', binding: { kind: 'immutable' } }))
            .toEqual([expect.stringContaining('cannot be immutable')]);
    });

    it('says what is wrong with any other binding, not that it is immutable_after_set', () => {
        for (const binding of [{ bind: 'actor.email' }, { assert: '' }]) {
            const said = messages({ name: 'customer', type: 'string', binding });
            expect(said.length).toBeGreaterThan(0);
            expect(said.join(' ')).not.toContain('immutable_after_set');
        }
    });

    it.each(['actor', 'value'])('refuses an argument named %s, a root a tool\'s assert reads', (name) => {
        expect(messages({ name, type: 'string' })).toEqual([expect.stringContaining(`cannot be named '${name}'`)]);
    });

    it('an assert binding parses on any argument', () => {
        expect(parse({ name: 'amount', type: 'number', binding: { kind: 'assert', rule: 'value <= account.limit' } }).success).toBe(true);
        expect(parse({ name: 'account', type: 'reference', references: 'accounts', send: 'number', binding: { kind: 'assert', rule: 'account.owner == actor.user_name' } }).success).toBe(true);
    });

    // QI-8 — the binding sources are DERIVED from the one `actor` vocabulary, never listed twice.
    it('SUPPORTED_BINDING_SOURCES is exactly `actor.` plus each member expression-core declares', () => {
        expect([...SUPPORTED_BINDING_SOURCES]).toEqual(ACTOR_MEMBERS.map((member) => `${ACTOR_BASE}.${member}`));
    });

    describe('in a contract, a reference argument resolves against the declared entities', () => {
        const contractWith = (input: Record<string, unknown>): SystemContract => SystemContractSchema.parse({
            metadata: { name: 'probe' },
            roles: [],
            entities: [{
                name: 'accounts',
                fields: [
                    { name: 'number', type: 'string' },
                    { name: 'branch', type: 'reference', references: 'accounts' },
                ],
            }],
            mcp_servers: [validServer({ allowed_tools: [{ name: 'balance', inputs: [input] }] })],
        });
        const refusalsOf = (input: Record<string, unknown>, options?: Parameters<typeof validateContract>[1]): string[] => {
            try {
                validateContract(contractWith(input), options);
                return [];
            } catch (error) {
                if (error instanceof ValidationError) return error.errors;
                throw error;
            }
        };

        it('admits an entity it declares and a field of it', () => {
            expect(refusalsOf({ name: 'account', type: 'reference', references: 'accounts', send: 'number' })).toEqual([]);
        });

        it('refuses an entity the contract does not declare', () => {
            expect(refusalsOf({ name: 'account', type: 'reference', references: 'ledgers', send: 'number' })).toEqual([
                'mcp_servers[0].allowed_tools[0].inputs[0].references: \'stripe.balance\': argument \'account\' references the entity \'ledgers\', which the contract does not declare',
            ]);
        });

        it('refuses a field the entity does not have', () => {
            expect(refusalsOf({ name: 'account', type: 'reference', references: 'accounts', send: 'iban' })).toEqual([
                expect.stringMatching(/^mcp_servers\[0\]\.allowed_tools\[0\]\.inputs\[0\]\.send: /),
            ]);
        });

        it('refuses sending a reference field: a Zarel id the server has no relationship to', () => {
            expect(refusalsOf({ name: 'account', type: 'reference', references: 'accounts', send: 'branch' })).toEqual([
                expect.stringContaining('a reference — a Zarel id the external server has no relationship to'),
            ]);
        });

        // A fragment that publishes only `mcp_servers` names entities only storage declares, so the
        // publish judges this over the contract as stored instead (`effectiveContractRefusals`).
        it('is deferred to the contract as stored when the publish says so', () => {
            expect(refusalsOf({ name: 'account', type: 'reference', references: 'ledgers', send: 'number' }, { effectiveContractRules: 'deferred' }))
                .toEqual([]);
        });

        it('judges a stored contract\'s shape with the same rule', () => {
            expect(mcpToolInputReferenceViolations({
                entities: [{ name: 'accounts', fields: [{ name: 'number', type: 'reference' }] }],
                mcp_servers: [{ namespace: 'bank', allowed_tools: [{ name: 'balance', inputs: [{ name: 'account', references: 'accounts', send: 'number' }] }] }],
            })).toEqual([expect.stringContaining('\'bank.balance\': argument \'account\' sends \'accounts.number\', a reference')]);
        });
    });
});
