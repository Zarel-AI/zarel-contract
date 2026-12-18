// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { parse as parseYaml } from 'yaml';
import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails, FieldRecord, PolicyAction, PolicyRecord } from '@zarel-ai/contract-model/authoring';
import { iterateGrants } from '@zarel-ai/contract-model/authoring/schemas';
import type { Locale } from '../src/parser/locale';
import type { ActionDefinition } from '../src/domain/types/actions-and-process-model';
import type { FlowSections } from '../src/serializer';

const EN = 'en' as Locale;

/** A policy row of the `support` tenant's `test_entity`, as the repository would hand it back. */
const policyOf = (role: string, action: PolicyAction): PolicyRecord => ({
    tenant_name: 'support',
    entity_name: 'test_entity',
    role,
    action,
    i18n: {},
    is_active: true,
    created_at: new Date('2026-01-01'),
    updated_at: new Date('2026-01-01'),
});

describe('EntitySerializer', () => {
    const createMockSchema = (overrides: Partial<EntityWithDetails> = {}): EntityWithDetails => ({
        tenant_name: 'support',
        name: 'test_entity',
        i18n: { [EN]: { label: 'Test Entity', description: 'A test entity for testing' } },
        is_active: true,
        created_at: new Date('2026-01-01'),
        updated_at: new Date('2026-01-01'),
        fields: [
            {
                tenant_name: 'support',
                entity_name: 'test_entity',
                name: 'title',
                i18n: { [EN]: { label: 'Title', description: 'The title of the entity' } },
                field_type: 'string',
                is_required: true,
                position: 0,
                is_active: true,
                created_at: new Date('2026-01-01'),
                updated_at: new Date('2026-01-01'),
            },
            {
                tenant_name: 'support',
                entity_name: 'test_entity',
                name: 'status',
                i18n: { [EN]: { label: 'Status' } },
                field_type: 'enum',
                is_required: true,
                options: ['pending', 'active', 'completed'],
                default_value: 'pending',
                position: 1,
                is_active: true,
                created_at: new Date('2026-01-01'),
                updated_at: new Date('2026-01-01'),
            },
        ],
        policies: [
            policyOf('admin', 'create'),
            policyOf('admin', 'read'),
            policyOf('owner', 'read'),
        ],
        ...overrides,
    });

    describe('toYAML', () => {
        it('should serialize schema to valid YAML', () => {
            const schema = createMockSchema();
            const yaml = EntitySerializer.toYAML(schema);

            // spec-039: structural YAML carries names + types + structural
            // settings; semantic content (`Test Entity`, descriptions,
            // policy labels) emits to a sibling `*.i18n.en.yaml` and is
            // intentionally NOT in the structural file.
            expect(yaml).toContain('test_entity');
            expect(yaml).toContain('title');
            expect(yaml).toContain('status');
            expect(yaml).toContain('pending');
            expect(yaml).not.toContain('Test Entity');
        });

        // `payment_kind` is what the loader derived (FR-006), and the transition schema is strict: an export that
        // wrote it would refuse its own republish.
        it('does not export the payment_kind the loader derived for a transition', () => {
            const base = createMockSchema();
            const schema = createMockSchema({
                fields: base.fields.map((f) => (f.name === 'status'
                    ? { ...f, transitions: [{
                        from: 'pending',
                        to: 'active',
                        payment_kind: 'checkout' as const,
                        checkout: { service: 'cobros', amount: 'fee', payer: 'owner', outcomes: { succeeded: { to: 'completed' } } },
                    }] }
                    : f)),
            });
            const yaml = EntitySerializer.toYAML(schema);
            expect(yaml).toContain('checkout:');
            expect(yaml).not.toContain('payment_kind');
        });

        it('should include metadata when provided', () => {
            const schema = createMockSchema();
            const yaml = EntitySerializer.toYAML(schema, {
                name: 'my-tenant',
                domain: 'my-application',
            });

            expect(yaml).toContain('name: my-tenant');
            expect(yaml).toContain('domain: my-application');
        });

        it('should use tenant_name as default metadata name', () => {
            const schema = createMockSchema();
            const yaml = EntitySerializer.toYAML(schema);

            expect(yaml).toContain('metadata');
            expect(yaml).toContain('name: support');
        });

        // spec-052 (Desk Spec 4) — QI-002: branding round-trips parse-side
        // (serialize → re-parse yields the same branding block).
        it('round-trips metadata.branding through serialize → parse', () => {
            const schema = createMockSchema();
            const yaml = EntitySerializer.toYAML(schema, {
                name: 'acme-corp',
                branding: { logo_url: 'https://acme.example/logo.svg', accent_color: '#7C3AED' },
            });

            const parsed = ContractParser.parse(yaml);
            expect(parsed.metadata.branding).toEqual({
                logo_url: 'https://acme.example/logo.svg',
                accent_color: '#7C3AED',
            });
        });

        it('should preserve field order by position', () => {
            const schema = createMockSchema();
            const yaml = EntitySerializer.toYAML(schema);

            const titleIndex = yaml.indexOf('title');
            const statusIndex = yaml.indexOf('status');
            expect(titleIndex).toBeLessThan(statusIndex);
        });

        it('should include policies in output', () => {
            const schema = createMockSchema();
            // ADR-0136: entity policies emit as the role-centric authorization
            // block (never inline on the entity); the caller supplies the
            // projected authz. `role` and `on` are VALUES, not map keys.
            const authorization = [
                { role: 'admin', grants: [{ on: 'records/test_entity', actions: [{ create: { fields: { kind: 'all' as const } } }, { read: { fields: { kind: 'all' as const } } }] }] },
                { role: 'owner', grants: [{ on: 'records/test_entity', actions: [{ read: { fields: { kind: 'all' as const } } }] }] },
            ];
            const yaml = EntitySerializer.toYAML(
                schema,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                authorization,
            );
            const contract = ContractParser.parse(yaml);

            expect(contract.entities[0]).not.toHaveProperty('policies');
            expect(contract.authorization).toEqual([
                { role: 'admin', grants: [{ on: 'records/test_entity', actions: [{ create: { fields: { kind: 'all' as const } } }, { read: { fields: { kind: 'all' as const } } }] }] },
                { role: 'owner', grants: [{ on: 'records/test_entity', actions: [{ read: { fields: { kind: 'all' as const } } }] }] },
            ]);
        });

    });

    describe('toYAMLMultiple', () => {
        it('should serialize multiple schemas to single YAML document', () => {
            const schema1 = createMockSchema({ name: 'entity_one' });
            const schema2 = createMockSchema({ name: 'entity_two' });

            const yaml = EntitySerializer.toYAMLMultiple(
                [schema1, schema2],
                { name: 'multi_entity_tenant', domain: 'multi-entity-app' },
            );

            expect(yaml).toContain('multi_entity_tenant');
            expect(yaml).toContain('entity_one');
            expect(yaml).toContain('entity_two');
        });

        it('should deduplicate roles across schemas', () => {
            const schema1 = createMockSchema({ name: 'entity_one' });
            const schema2 = createMockSchema({ name: 'entity_two' });

            const yaml = EntitySerializer.toYAMLMultiple(
                [schema1, schema2],
                { name: 'test-tenant' },
            );

            // Count occurrences of 'admin' in roles section (should be unique)
            const parsed = parseYaml(yaml) as { roles?: Array<{ name: string }> };
            expect(parsed.roles).toBeDefined();
            const adminRoles = parsed.roles!.filter((r: any) => r.name === 'admin');
            expect(adminRoles).toHaveLength(1);
        });

        it('should round-trip explicit contract and runtime authorization', () => {
            const schema = createMockSchema({ name: 'tickets' });

            const yaml = EntitySerializer.toYAMLMultiple(
                [schema],
                { name: 'support' },
                undefined,
                undefined,
                undefined,
                undefined,
                {
                    capabilities: [
                        {
                            name: 'collect_ticket',
                            type: 'validation',
                            description: 'Collect ticket input',
                            config: { schema_ref: 'ticket_payload' },
                        },
                    ],
                    schemas: [{ name: 'ticket_payload', fields: [{ name: 'subject', type: 'string', required: false }] }],
                    flows: [
                        {
                            name: 'ticket_intake',
                            description: 'Ticket intake flow',
                            trigger: { type: 'conversational', intent: 'user wants to file a ticket' },
                            steps: [
                                {
                                    name: 'create_ticket',
                                    capability: 'collect_ticket',
                                    input: { subject: 'a ticket' },
                                },
                            ],
                        },
                    ],
                } as unknown as FlowSections, // the structural form the serializer writes: no `i18n` in the YAML
                [
                    // ADR-0136: role-centric authz — the config-section grant, the
                    // record grant, and the flow grant all live under their role.
                    {
                        role: 'admin',
                        grants: [
                            { on: 'authorization', actions: [{ update: {} }] },
                            { on: 'records/tickets', actions: [{ read: { fields: { kind: 'all' as const } } }] },
                            { on: 'flows/instances/ticket_intake', actions: [{ trigger: {} }] },
                        ],
                    },
                ],
            );

            const contract = ContractParser.parse(yaml);
            const schemas = EntitySerializer.fromYAML(yaml, 'import_user');

            const adminGrants = [...iterateGrants(contract.authorization ?? [])]
                .filter((g) => g.role === 'admin');
            const actionsOn = (onPath: string): string[] =>
                adminGrants.filter((g) => g.onPath === onPath).map((g) => g.action);
            expect(actionsOn('authorization')).toEqual(['update']);
            expect(actionsOn('records/tickets')).toEqual(['read']);
            expect(actionsOn('flows/instances/ticket_intake')).toEqual(['trigger']);
            expect(schemas[0].policies).toHaveLength(1);
            expect(schemas[0].policies[0].role).toBe('admin');
            expect(schemas[0].policies[0].action).toBe('read');
        });

        it('should reject a scope qualifier on a records authorization grant', () => {
            const yamlWithScopeOnRecords = `spec_version: "1.0"
metadata:
  name: support
roles:
  - name: admin
entities:
  - name: tickets
    fields:
      - name: status
        type: string
authorization:
  - role: admin
    grants:
      - on: records/tickets
        actions:
          - read:
              scope:
                - runtime
              fields: { kind: all }
`;

            expect(() => ContractParser.parse(yamlWithScopeOnRecords)).toThrow();
        });

        it('should reject pseudo roles on a contract (config-section) authorization on-path', () => {
            const yamlWithPseudoRoleInContractAuthorization = `spec_version: "1.0"
metadata:
  name: support
roles:
  - name: admin
entities:
  - name: tickets
    fields:
      - name: status
        type: string
authorization:
  - role: owner
    grants:
      - on: authorization
        actions:
          - read: {}
`;

            expect(() => ContractParser.parse(yamlWithPseudoRoleInContractAuthorization)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/contract authorization/i)]) }));
        });
    });

    describe('fromYAML', () => {
        const validYAML = `metadata:
  name: tenant-food
roles:
  - name: admin
authorization:
  - role: admin
    grants:
      - on: records/imported_entity
        actions:
          - create: { fields: { kind: all } }
          - read: { fields: { kind: all } }
entities:
  - name: imported_entity
    fields:
      - name: title
        type: string
        required: true
      - name: priority
        type: enum
        options:
          - low
          - medium
          - high
        default: medium
`;

        it('should deserialize YAML to schema objects with tenant from metadata.name', () => {
            const schemas = EntitySerializer.fromYAML(validYAML, 'import_user');

            expect(schemas).toHaveLength(1);
            expect(schemas[0].name).toBe('imported_entity');
            expect(schemas[0].tenant_name).toBe('tenant-food');
            expect(schemas[0].is_active).toBe(true);
        });

        it('should preserve field definitions', () => {
            const schemas = EntitySerializer.fromYAML(validYAML, 'import_user');
            const schema = schemas[0];

            expect(schema.fields).toHaveLength(2);
            expect(schema.fields[0].name).toBe('title');
            expect(schema.fields[0].field_type).toBe('string');
            expect(schema.fields[0].is_required).toBe(true);
            expect(schema.fields[1].name).toBe('priority');
            expect(schema.fields[1].field_type).toBe('enum');
            expect(schema.fields[1].options).toEqual(['low', 'medium', 'high']);
        });

        it('should preserve policy definitions', () => {
            const schemas = EntitySerializer.fromYAML(validYAML, 'import_user');
            const schema = schemas[0];

            expect(schema.policies).toHaveLength(2);
            expect(schema.policies[0].role).toBe('admin');
            expect(schema.policies[0].action).toBe('create');
            expect(schema.policies[1].action).toBe('read');
        });

        it('should set default values for optional fields', () => {
            const schemas = EntitySerializer.fromYAML(validYAML, 'import_user');
            const schema = schemas[0];

            expect(schema.is_active).toBe(true);
            expect(schema.fields[0].position).toBe(0);
            expect(schema.fields[1].position).toBe(1);
        });

        it('should refuse the retired ref/ref[] aliases', () => {
            const yamlWithAliases = `
spec_version: "1.0"
metadata:
  name: test-tenant
roles: []
entities:
  - name: users
    fields:
      - name: name
        type: string
  - name: orders
    fields:
      - name: customer
        type: ref
        references: users
`;
            expect(() => EntitySerializer.fromYAML(yamlWithAliases, 'test_user')).toThrow();
        });

        it('should handle multiple entities', () => {
            const multiEntityYAML = `
metadata:
  name: multi_tenant
roles: []
entities:
  - name: first_entity
    fields:
      - name: field_a
        type: string
  - name: second_entity
    fields:
      - name: field_b
        type: number
`;
            const schemas = EntitySerializer.fromYAML(multiEntityYAML, 'user');

            expect(schemas).toHaveLength(2);
            expect(schemas[0].name).toBe('first_entity');
            expect(schemas[0].tenant_name).toBe('multi_tenant');
            expect(schemas[1].name).toBe('second_entity');
        });

        it('should require tenant name when YAML metadata.name is absent and no override is provided', () => {
            const yamlWithoutTenantName = `
metadata:
  domain: testing
roles: []
entities:
  - name: imported_entity
    fields:
      - name: title
        type: string
`;

            expect(() => EntitySerializer.fromYAML(yamlWithoutTenantName, 'import_user')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringContaining('Tenant name is required: provide metadata.name in the YAML or pass tenantNameOverride.')]) }));
        });

        it('should use tenantNameOverride when YAML metadata.name is absent', () => {
            const yamlWithoutTenantName = `
metadata:
  domain: testing
roles: []
entities:
  - name: imported_entity
    fields:
      - name: title
        type: string
`;

            const schemas = EntitySerializer.fromYAML(
                yamlWithoutTenantName,
                'import_user',
                'tenant_from_override',
            );

            expect(schemas).toHaveLength(1);
            expect(schemas[0].tenant_name).toBe('tenant_from_override');
        });

    });

    describe('validateYAML', () => {
        it('should return valid=true for valid YAML', () => {
            const validYAML = `
metadata:
  name: test-tenant
roles: []
entities:
  - name: test_entity
    fields:
      - name: title
        type: string
`;
            const result = EntitySerializer.validateYAML(validYAML);

            expect(result.valid).toBe(true);
            expect(result.errors).toHaveLength(0);
        });

        // Was `should return error for missing metadata`, and it had stopped testing its
        // own name: `metadata` is defaulted BY DESIGN so fragment YAMLs can omit it, so
        // the fixture below was invalid only because it also omitted `roles` — the one
        // section that was still required. T129 made `roles` optional too, which exposed
        // that the assertion had been passing for a reason its name never mentioned.
        // Rewritten to pin what is actually true, and it is a property the composition
        // model depends on: a fragment omitting the identity header is ACCEPTED.
        it('accepts a fragment with neither metadata nor roles (the overlay case)', () => {
            const fragmentYAML = `
entities:
  - name: test_entity
    fields:
      - name: title
        type: string
`;
            const result = EntitySerializer.validateYAML(fragmentYAML);

            expect(result.valid).toBe(true);
            expect(result.errors).toHaveLength(0);
        });

        it('should accept contracts with no entities (empty-tenant bootstrap)', () => {
            const emptyYAML = `
metadata:
  name: test-tenant
roles: []
entities: []
`;
            const result = EntitySerializer.validateYAML(emptyYAML);

            expect(result.valid).toBe(true);
            expect(result.errors).toEqual([]);
        });

        it('should return error for entity without name', () => {
            const invalidYAML = `
metadata:
  name: test-tenant
roles: []
entities:
  - fields:
      - name: title
        type: string
`;
            const result = EntitySerializer.validateYAML(invalidYAML);

            expect(result.valid).toBe(false);
            // This YAML PARSES — what fails is a rule about what it says, and the prefix now
            // says so. It read `YAML parsing error`, which sent the author looking for a syntax
            // problem that is not there; any caller branching on that prefix to tell the two apart
            // misclassified every schema refusal, which is the whole `uniqueNames` family.
            expect(result.errors.some(e => e.includes('Contract validation error'))).toBe(true);
            expect(result.errors.some(e => e.includes('YAML parsing error'))).toBe(false);
        });

        it('should return error for entity without fields', () => {
            const invalidYAML = `
metadata:
  name: test-tenant
roles: []
entities:
  - name: empty_entity
`;
            const result = EntitySerializer.validateYAML(invalidYAML);

            expect(result.valid).toBe(false);
            expect(result.errors.some(e => e.includes('Contract validation error'))).toBe(true);
        });

        it('should return error for duplicate field names', () => {
            const invalidYAML = `
metadata:
  name: test-tenant
roles: []
entities:
  - name: test_entity
    fields:
      - name: title
        type: string
      - name: title
        type: number
`;
            const result = EntitySerializer.validateYAML(invalidYAML);

            // The refusal now comes from `entities[].fields[]`'s own uniqueness rule, which
            // `ContractParser.parse` applies — not from a duplicate-field loop this door kept for
            // itself. Same verdict, one seam, and every other caller of the parser gets it too.
            expect(result.valid).toBe(false);
            expect(result.errors.some(e => e.includes('Duplicate field name \'title\''))).toBe(true);
            expect(result.errors.some(e => e.includes('Contract validation error'))).toBe(true);
        });

        it('should handle malformed YAML', () => {
            const malformedYAML = `
metadata:
  name: Test
entities:
  - name: [invalid
`;
            const result = EntitySerializer.validateYAML(malformedYAML);

            expect(result.valid).toBe(false);
            expect(result.errors.some(e => e.includes('YAML parsing error'))).toBe(true);
        });
    });

    describe('diff', () => {
        it('should detect added fields', () => {
            const oldSchema = createMockSchema();
            const newSchema = createMockSchema({
                fields: [
                    ...oldSchema.fields,
                    {
                        tenant_name: 'support',
                        entity_name: 'test_entity',
                        name: 'new_field',
                        i18n: {},
                        field_type: 'string',
                        is_required: false,
                        position: 2,
                        is_active: true,
                        created_at: new Date(),
                        updated_at: new Date(),
                    },
                ],
            });

            const diff = EntitySerializer.diff(oldSchema, newSchema);

            expect(diff.added_fields).toContain('new_field');
            expect(diff.removed_fields).toHaveLength(0);
        });

        it('should detect removed fields', () => {
            const oldSchema = createMockSchema();
            const newSchema = createMockSchema({
                fields: [oldSchema.fields[0]], // Only keep first field
            });

            const diff = EntitySerializer.diff(oldSchema, newSchema);

            expect(diff.removed_fields).toContain('status');
            expect(diff.added_fields).toHaveLength(0);
        });

        it('should detect modified fields', () => {
            const oldSchema = createMockSchema();
            const newSchema = createMockSchema({
                fields: oldSchema.fields.map(f =>
                    f.name === 'title'
                        ? { ...f, field_type: 'number' as const }
                        : f,
                ),
            });

            const diff = EntitySerializer.diff(oldSchema, newSchema);

            expect(diff.modified_fields).toContain('title');
        });

        it('should detect added policies', () => {
            const oldSchema = createMockSchema();
            const newSchema = createMockSchema({
                policies: [
                    ...oldSchema.policies,
                    {
                        tenant_name: 'support',
                        entity_name: 'test_entity',
                        role: 'viewer',
                        action: 'read' as const,
                        i18n: {},
                        is_active: true,
                        created_at: new Date(),
                        updated_at: new Date(),
                    },
                ],
            });

            const diff = EntitySerializer.diff(oldSchema, newSchema);

            expect(diff.added_policies).toContain('viewer:read');
        });

        it('should detect removed policies', () => {
            const oldSchema = createMockSchema();
            const newSchema = createMockSchema({
                policies: oldSchema.policies.slice(0, 1),
            });

            const diff = EntitySerializer.diff(oldSchema, newSchema);

            expect(diff.removed_policies.length).toBeGreaterThan(0);
        });

        it('should return empty diff for identical schemas', () => {
            const schema = createMockSchema();

            const diff = EntitySerializer.diff(schema, schema);

            expect(diff.added_fields).toHaveLength(0);
            expect(diff.removed_fields).toHaveLength(0);
            expect(diff.modified_fields).toHaveLength(0);
            expect(diff.added_policies).toHaveLength(0);
            expect(diff.removed_policies).toHaveLength(0);
        });
    });

    describe('reference field round-trip', () => {
        // =====================================================================
        // ADR-0032: Reference field round-trip
        // =====================================================================

        it('should round-trip reference[] field with references property', () => {
            const ordersSchema = createMockSchema({
                name: 'orders',
                fields: [
                    {
                        tenant_name: 'support',
                        entity_name: 'orders',
                        name: 'items',
                        i18n: { [EN]: { label: 'Order Items' } },
                        field_type: 'reference[]',
                        is_required: true,
                        references: 'menu_items',
                        position: 0,
                        is_active: true,
                        created_at: new Date(),
                        updated_at: new Date(),
                    },
                ],
            });
            const menuSchema = createMockSchema({
                name: 'menu_items',
                fields: [
                    {
                        tenant_name: 'support',
                        entity_name: 'menu_items',
                        name: 'name',
                        i18n: { [EN]: { label: 'Name' } },
                        field_type: 'string',
                        is_required: true,
                        position: 0,
                        is_active: true,
                        created_at: new Date(),
                        updated_at: new Date(),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAMLMultiple(
                [ordersSchema, menuSchema],
                { name: 'food_delivery' },
            );

            expect(yaml).toContain('reference[]');
            expect(yaml).toContain('references: menu_items');

            const imported = EntitySerializer.fromYAML(yaml, 'user');
            const itemsField = imported[0].fields[0];
            expect(itemsField.field_type).toBe('reference[]');
            expect(itemsField.references).toBe('menu_items');
            expect(itemsField.is_required).toBe(true);
        });

        it('should round-trip single reference field', () => {
            const ordersSchema = createMockSchema({
                name: 'orders',
                fields: [
                    {
                        tenant_name: 'support',
                        entity_name: 'orders',
                        name: 'customer',
                        i18n: { [EN]: { label: 'Customer' } },
                        field_type: 'reference',
                        is_required: true,
                        references: 'customers',
                        position: 0,
                        is_active: true,
                        created_at: new Date(),
                        updated_at: new Date(),
                    },
                ],
            });
            const customerSchema = createMockSchema({
                name: 'customers',
                fields: [
                    {
                        tenant_name: 'support',
                        entity_name: 'customers',
                        name: 'name',
                        i18n: { [EN]: { label: 'Name' } },
                        field_type: 'string',
                        is_required: true,
                        position: 0,
                        is_active: true,
                        created_at: new Date(),
                        updated_at: new Date(),
                    },
                ],
            });

            const yaml = EntitySerializer.toYAMLMultiple(
                [ordersSchema, customerSchema],
                { name: 'tenant-test' },
            );
            const imported = EntitySerializer.fromYAML(yaml, 'user');
            const customerField = imported[0].fields[0];
            expect(customerField.field_type).toBe('reference');
            expect(customerField.references).toBe('customers');
        });
    });

    // =================================================================
    // ADR-0033: Assistant Config Round-Trip
    // =================================================================

    describe('Treatment Round-Trip (ADR-0033 / ADR-0138)', () => {
        it('should round-trip the treatment through toYAMLMultiple → fromYAML', () => {
            const schema = createMockSchema({
                name: 'items',
                tenant_name: 'tenant-test',
            });

            const runtimeConfig = {
                llm: {
                    // SpecKit 010 / ADR-0087: services[] replaces single-provider shape.
                    services: [{ name: 'primary', provider: 'gemini' as const, model: 'gemini-3.5-flash-lite', priority: 10, temperature: 0.1, max_tokens: 4096 }],
                    confidence_threshold: 0.7,
                },
                // ADR-0133 lifted the treatment out of `llm`; ADR-0138 made it a root.
                treatment: {
                    persona: 'You are a friendly helper.',
                    instructions: ['Always be polite', 'Suggest next steps', 'Use warm tone', 'Never invent a value.'],
                },
            };

            const yaml = EntitySerializer.toYAMLMultiple(
                [schema],
                { name: 'tenant-test' },
                undefined,
                runtimeConfig);

            // Verify the treatment section is emitted
            expect(yaml).toContain('treatment:');
            expect(yaml).toContain('You are a friendly helper.');
            expect(yaml).toContain('Always be polite');
            expect(yaml).toContain('Use warm tone');
            expect(yaml).toContain('Never invent a value.');

            // Verify round-trip via extractTreatmentFromYAML
            const extracted = EntitySerializer.extractTreatmentFromYAML(yaml);
            expect(extracted).toBeDefined();
            expect(extracted!.persona).toBe('You are a friendly helper.');
            expect(extracted!.instructions).toEqual(['Always be polite', 'Suggest next steps', 'Use warm tone', 'Never invent a value.']);
        });

        it('should omit the treatment section when not provided', () => {
            const schema = createMockSchema({
                name: 'items',
                tenant_name: 'tenant-test',
            });

            const yaml = EntitySerializer.toYAMLMultiple(
                [schema],
                { name: 'tenant-test' },
            );

            expect(yaml).not.toContain('assistant:');
            const extracted = EntitySerializer.extractTreatmentFromYAML(yaml);
            expect(extracted).toBeUndefined();
        });
    });

    // =================================================================
    // The `Governance Config Round-Trip (ADR-0046)` describe lived here and asserted that the
    // block survived `toYAMLMultiple` → `extractGovernanceConfigFromYAML`. ADR-0144 dissolved
    // the block: the serializer takes no governance argument, the extractor is gone, and what
    // the block held round-trips where it now lives — `actions[].enforcement` through the
    // actions parameter, the quota bounds through `quotas`.

    // =================================================================
    // ADR-0046: Actions Round-Trip
    // =================================================================

    describe('Actions Round-Trip (ADR-0046)', () => {
        it('should round-trip actions through toYAMLMultiple → extractActionsFromYAML', () => {
            const schema = createMockSchema({ name: 'items', tenant_name: 'tenant-test' });
            // spec-039 T025: action `description` moved to sibling i18n.
            const actions = [
                {
                    name: 'create_item',
                    entity: 'items',
                    type: 'create',
                    effects: { writes: [{ entity: 'items', field: 'title' }] },
                },
            ] as unknown as ActionDefinition[]; // the structural form the serializer writes: an action carries no `i18n` in the YAML

            const yaml = EntitySerializer.toYAMLMultiple(
                [schema],
                { name: 'tenant-test' },
                undefined,
                undefined,
                actions,
            );

            expect(yaml).toContain('actions:');
            expect(yaml).toContain('create_item');

            const extracted = EntitySerializer.extractActionsFromYAML(yaml);
            expect(extracted).toHaveLength(1);
            expect(extracted[0].name).toBe('create_item');
            expect(extracted[0].entity).toBe('items');
            expect(extracted[0].type).toBe('create');
        });

        it('should return empty array when no actions', () => {
            const schema = createMockSchema({ name: 'items', tenant_name: 'tenant-test' });
            const yaml = EntitySerializer.toYAMLMultiple([schema], { name: 'tenant-test' });

            const extracted = EntitySerializer.extractActionsFromYAML(yaml);
            expect(extracted).toEqual([]);
        });
    });

    // =================================================================
    // ADR-0046: Entity Enrichment Fields Round-Trip
    // =================================================================

    describe('Entity enrichment fields round-trip (ADR-0046)', () => {
        it('should round-trip semantic_triggers through toYAML → fromYAML', () => {
            const schema = createMockSchema({
                name: 'orders',
                semantic_triggers: ['order placed', 'payment received'],
            });
            const yaml = EntitySerializer.toYAML(schema, { name: 'tenant-test' });

            const imported = EntitySerializer.fromYAML(yaml, 'user');
            expect(imported[0].semantic_triggers).toEqual(['order placed', 'payment received']);
        });

        it('should round-trip tool_hints through toYAML → fromYAML', () => {
            const schema = createMockSchema({
                name: 'orders',
                tool_hints: {
                    when_to_use: 'Use for order management',
                    when_not_to_use: 'Not for inventory',
                },
            });
            const yaml = EntitySerializer.toYAML(schema, { name: 'tenant-test' });
            expect(yaml).toContain('when_to_use');

            const imported = EntitySerializer.fromYAML(yaml, 'user');
            expect(imported[0].tool_hints).toEqual({
                when_to_use: 'Use for order management',
                when_not_to_use: 'Not for inventory',
            });
        });

        it('should round-trip compute block through toYAML → fromYAML', () => {
            const schema = createMockSchema({
                name: 'orders',
                fields: [
                    {
                        tenant_name: 'support',
                        entity_name: 'orders',
                        name: 'quantity',
                        field_type: 'number',
                        is_required: true,
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    } as FieldRecord,
                    {
                        tenant_name: 'support',
                        entity_name: 'orders',
                        name: 'unit_price',
                        field_type: 'number',
                        is_required: true,
                        position: 1,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                    } as FieldRecord,
                    {
                        tenant_name: 'support',
                        entity_name: 'orders',
                        name: 'total',
                        field_type: 'number',
                        is_required: false,
                        position: 2,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                        compute: {
                            expression: 'quantity * unit_price',
                            strategy: 'write',
                            cache: true,
                        },
                    } as FieldRecord,
                ],
            });
            const yaml = EntitySerializer.toYAML(schema, { name: 'tenant-test' });
            expect(yaml).toContain('compute');
            expect(yaml).toContain('quantity * unit_price');

            const imported = EntitySerializer.fromYAML(yaml, 'user');
            const totalField = imported[0].fields.find(f => f.name === 'total');
            expect(totalField).toBeDefined();
            expect(totalField!.compute).toEqual({
                expression: 'quantity * unit_price',
                strategy: 'write',
                cache: true,
            });
            expect(totalField!.is_required).toBe(false);
        });

        it('should omit compute block when not present', () => {
            const schema = createMockSchema({ name: 'orders' });
            const yaml = EntitySerializer.toYAML(schema, { name: 'tenant-test' });
            expect(yaml).not.toContain('compute');

            const imported = EntitySerializer.fromYAML(yaml, 'user');
            for (const field of imported[0].fields) {
                expect(field.compute).toBeUndefined();
            }
        });

        it('should round-trip compute block with strategy=read and cache=false', () => {
            const schema = createMockSchema({
                name: 'orders',
                fields: [
                    {
                        tenant_name: 'support',
                        entity_name: 'orders',
                        name: 'label',
                        field_type: 'string',
                        is_required: false,
                        position: 0,
                        is_active: true,
                        created_at: new Date('2026-01-01'),
                        updated_at: new Date('2026-01-01'),
                        compute: {
                            expression: '"Order #" + id',
                            strategy: 'read',
                            cache: false,
                        },
                    } as FieldRecord,
                ],
            });
            const yaml = EntitySerializer.toYAML(schema, { name: 'tenant-test' });
            const imported = EntitySerializer.fromYAML(yaml, 'user');
            expect(imported[0].fields[0].compute).toEqual({
                expression: '"Order #" + id',
                strategy: 'read',
                cache: false,
            });
        });

        it('should omit enrichment fields when not present', () => {
            const schema = createMockSchema({ name: 'orders' });
            const yaml = EntitySerializer.toYAML(schema, { name: 'tenant-test' });

            expect(yaml).not.toContain('semantic_triggers');
            expect(yaml).not.toContain('tool_hints');

            const imported = EntitySerializer.fromYAML(yaml, 'user');
            expect(imported[0].semantic_triggers).toBeUndefined();
            expect(imported[0].tool_hints).toBeUndefined();
        });
    });
});
