// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Round-trip + validation test for `system` grants (ADR-0102 S2; re-expressed
 * for ADR-0136 role-centric).
 *
 * Parses YAML → re-serializes via `EntitySerializer.toYAML` → re-parses, and
 * asserts the `system` on-path grants survive intact. Also asserts the settled
 * action enum is enforced at parse, that a `manage_credentials` grant is
 * accepted (FR-009/SC-004), and the M1 naming guard (the runtime system action
 * `manage_credentials` is distinct from ADR-0087's `manage_credential`).
 *
 * Contract-package-only (no DB).
 */

import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails, AuthorizationConfig } from '@zarel-ai/contract-model/authoring';
import { iterateGrants } from '@zarel-ai/contract-model/authoring/schemas';

function buildYaml(authorizationYaml: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-sys',
        'roles:',
        '  - name: owner',
        '  - name: support',
        'entities:',
        '  - name: order',
        '    fields:',
        '      - name: id',
        '        type: string',
        ...authorizationYaml.split('\n'),
    ].join('\n');
}

const yamlWithSystem = buildYaml([
    'authorization:',
    '  - role: owner',
    '    grants:',
    '      - on: system',
    '        actions:',
    '          - view_traces: {}',
    '          - manage_credentials: {}',
    '  - role: support',
    '    grants:',
    '      - on: system',
    '        actions:',
    '          - view_traces: {}',
].join('\n'));

const EXPECTED: AuthorizationConfig = [
    { role: 'owner', grants: [{ on: 'system', actions: [{ view_traces: {} }, { manage_credentials: {} }] }] },
    { role: 'support', grants: [{ on: 'system', actions: [{ view_traces: {} }] }] },
];

/**
 * Read a role's `system` actions THROUGH the seam. These assertions used to
 * navigate the container (`authorization.owner.system`); with the container a
 * list that is both wrong and beside the point — `iterateGrants` is the single
 * read seam every consumer uses, so the test should use it too.
 */
function systemActionsFor(parsed: { authorization?: AuthorizationConfig }, role: string): string[] {
    return [...iterateGrants(parsed.authorization ?? [])]
        .filter((g) => g.kind === 'system' && g.role === role)
        .map((g) => g.action);
}

describe('system-action grants round-trip + validation (ADR-0102 S2, ADR-0136)', () => {
    it('parses the system on-path grants', () => {
        const parsed = ContractParser.parse(yamlWithSystem);
        expect(parsed.authorization).toEqual(EXPECTED);
    });

    it('serialises the system grants back and survives re-parse', () => {
        const parsed = ContractParser.parse(yamlWithSystem);
        const entity = {
            name: 'order',
            fields: [
                { name: 'id', field_type: 'string', is_required: false },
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
        expect(reparsed.authorization).toEqual(EXPECTED);
    });

    it('accepts a manage_credentials grant (FR-009/SC-004) — declared and grantable', () => {
        const parsed = ContractParser.parse(yamlWithSystem);
        expect(systemActionsFor(parsed, 'owner')).toContain('manage_credentials');
    });

    it('accepts + round-trips a manage_webhooks grant (ADR-0102 S5b-b Cat-1)', () => {
        const yaml = buildYaml([
            'authorization:',
            '  - role: owner',
            '    grants:',
            '      - on: system',
            '        actions:',
            '          - manage_webhooks: {}',
        ].join('\n'));
        const parsed = ContractParser.parse(yaml);
        expect(parsed.authorization).toEqual([{ role: 'owner', grants: [{ on: 'system', actions: [{ manage_webhooks: {} }] }] }]);
    });

    it('accepts the six pending Cat-1 actions as valid vocabulary (never seeded, but parseable)', () => {
        for (const action of ['manage_plugins', 'manage_mcp_server', 'edit_persona', 'manage_ip_allowlist', 'manage_credit_topups', 'manage_sso']) {
            const yaml = buildYaml([
                'authorization:',
                '  - role: owner',
                '    grants:',
                '      - on: system',
                '        actions:',
                `          - ${action}: {}`,
            ].join('\n'));
            expect(() => ContractParser.parse(yaml)).not.toThrow();
        }
    });

    it('rejects an unknown system action (SC-004)', () => {
        const bad = buildYaml([
            'authorization:',
            '  - role: owner',
            '    grants:',
            '      - on: system',
            '        actions:',
            '          - delete_everything: {}',
        ].join('\n'));
        expect(() => ContractParser.parse(bad)).toThrow();
    });

    it('M1 guard: runtime system action manage_credentials (plural) is distinct from llm-service manage_credential (singular)', () => {
        // The runtime `system` enum value is the plural form...
        const parsed = ContractParser.parse(yamlWithSystem);
        expect(new Set(systemActionsFor(parsed, 'owner')).has('manage_credentials')).toBe(true);
        // ...and the singular llm-service action is NOT a valid `system` action.
        const badSingular = buildYaml([
            'authorization:',
            '  - role: owner',
            '    grants:',
            '      - on: system',
            '        actions:',
            '          - manage_credential: {}',
        ].join('\n'));
        expect(() => ContractParser.parse(badSingular)).toThrow();
    });
});
