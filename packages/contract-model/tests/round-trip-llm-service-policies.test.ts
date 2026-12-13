// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Round-trip integration test for llm-service authorization grants
 * (T044, SpecKit 010 / ADR-0087; re-expressed for ADR-0136 role-centric).
 *
 * Parses YAML → re-serializes via `EntitySerializer.toYAML` → re-parses, and
 * asserts the per-scope `use` grants survive intact and byte-stable. The two
 * plane-split buckets (contract-scope + runtime-scope) are now a single
 * `use` grant whose `scope` qualifier names the scope(s): bare `use` ⟺
 * `[runtime]`, and a grant present in BOTH scopes ⟺ `scope: [contract, runtime]`.
 *
 * This is a contract-package-only test (no DB) — it exercises parser + serializer
 * round-trip fidelity for the `llm/services/<name>` on-path.
 */

import { ContractParser, EntitySerializer, iterateGrants, effectiveLlmScope } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails, AuthorizationConfig } from '@zarel-ai/contract-model/authoring';

function buildYaml(authorizationYaml: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-a',
        'roles:',
        '  - name: customer',
        '  - name: analyst',
        '  - name: platform_admin',
        'entities:',
        '  - name: order',
        '    fields:',
        '      - name: id',
        '        type: string',
        'llm:',
        '  services:',
        '    - name: primary',
        '      provider: gemini',
        '      model: gemini-3.5-flash-lite',
        '      priority: 10',
        '    - name: backup',
        '      provider: anthropic',
        '      model: claude-sonnet-4-5-20250929',
        '      priority: 20',
        'treatment:',
        '  instructions: [r]',
        ...authorizationYaml.split('\n'),
    ].join('\n');
}

const yamlWithPolicies = buildYaml([
    'authorization:',
    '  - role: customer',
    '    grants:',
    '      - on: llm/services/primary',
    '        actions:',
    '          - use: {}',
    '  - role: analyst',
    '    grants:',
    '      - on: llm/services/primary',
    '        actions:',
    '          - use: {}',
    '      - on: llm/services/backup',
    '        actions:',
    '          - use: {}',
    '  - role: platform_admin',
    '    grants:',
    // present in BOTH scopes (was spec.llm_services + llm_services) → dual-scope use.
    '      - on: llm/services/backup',
    '        actions:',
    '          - use:',
    '              scope: [contract, runtime]',
].join('\n'));

const EXPECTED: AuthorizationConfig = [
    { role: 'customer', grants: [{ on: 'llm/services/primary', actions: [{ use: {} }] }] },
    {
        role: 'analyst',
        grants: [
            { on: 'llm/services/primary', actions: [{ use: {} }] },
            { on: 'llm/services/backup', actions: [{ use: {} }] },
        ],
    },
    {
        role: 'platform_admin',
        grants: [{ on: 'llm/services/backup', actions: [{ use: { scope: ['contract', 'runtime'] } }] }],
    },
];

/**
 * Export re-emits on-paths in CANONICAL order, which for `analyst` puts
 * `backup` before `primary` — the authored fixture lists them the other way
 * round. Under the map form `toEqual` compared objects and silently ignored key
 * order, so this canonicalization was invisible; as a list it is visible, which
 * is an improvement: the byte-stability QI-003 depends on IS this ordering.
 */
const EXPECTED_CANONICAL: AuthorizationConfig = [
    { role: 'customer', grants: [{ on: 'llm/services/primary', actions: [{ use: {} }] }] },
    {
        role: 'analyst',
        grants: [
            { on: 'llm/services/backup', actions: [{ use: {} }] },
            { on: 'llm/services/primary', actions: [{ use: {} }] },
        ],
    },
    {
        role: 'platform_admin',
        grants: [{ on: 'llm/services/backup', actions: [{ use: { scope: ['contract', 'runtime'] } }] }],
    },
];

describe('llm-service authorization grants round-trip (T044, ADR-0136)', () => {
    it('parses both per-scope grant buckets (contract + runtime scope on the same `use`)', () => {
        const parsed = ContractParser.parse(yamlWithPolicies);
        expect(parsed.authorization).toEqual(EXPECTED);
        // The dual-scope backup grant carries BOTH scopes; the bare `use`s default to [runtime].
        const grants = [...iterateGrants(parsed.authorization!)].filter((g) => g.kind === 'llm_services');
        const backupAdmin = grants.find((g) => g.role === 'platform_admin' && g.name === 'backup');
        expect(effectiveLlmScope(backupAdmin!)).toEqual(['contract', 'runtime']);
        const primaryCustomer = grants.find((g) => g.role === 'customer' && g.name === 'primary');
        expect(effectiveLlmScope(primaryCustomer!)).toEqual(['runtime']);
    });

    it('serialises grants back via EntitySerializer.toYAML and re-parses byte-stably', () => {
        const parsed = ContractParser.parse(yamlWithPolicies);
        const entity = {
            name: 'order',
            fields: [
                {
                    name: 'id',
                    field_type: 'string',
                    is_required: false,
                },
            ],
            policies: [],
        } as unknown as EntityWithDetails;
        const authorization: AuthorizationConfig = parsed.authorization!;
        const yaml = EntitySerializer.toYAML(
            entity,
            undefined,
            undefined,
            undefined,
            undefined,
            parsed.roles ?? [],
            undefined,
            authorization,
        );
        const reparsed = ContractParser.parse(yaml);
        expect(reparsed.authorization).toEqual(EXPECTED_CANONICAL);
        // The grant SET is unchanged by the reordering — only the emission order.
        const streamOf = (a: AuthorizationConfig): string[] =>
            [...iterateGrants(a)].map((g) => `${g.role}|${g.onPath}|${g.action}`).sort();
        expect(streamOf(reparsed.authorization!)).toEqual(streamOf(EXPECTED));
    });

    it('rejects an unknown action on an llm/services on-path', () => {
        const bad = buildYaml([
            'authorization:',
            '  - role: customer',
            '    grants:',
            '      - on: llm/services/primary',
            '        actions:',
            '          - drop_table: {}',
        ].join('\n'));
        expect(() => ContractParser.parse(bad)).toThrow();
    });

    it('rejects the retired per-service `manage_credential` action (ADR-0102 S3a)', () => {
        const bad = buildYaml([
            'authorization:',
            '  - role: customer',
            '    grants:',
            '      - on: llm/services/primary',
            '        actions:',
            '          - manage_credential: {}',
        ].join('\n'));
        expect(() => ContractParser.parse(bad)).toThrow();
    });
});
