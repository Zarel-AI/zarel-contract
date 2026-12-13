// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `assign_owner` on `records/<entity>` — the per-entity authority to create a record owned by
 * someone else. It parses and round-trips beside `create`, takes `when` like any record grant,
 * and refuses `fields`, because it names no field to scope. It is a records verb only.
 *
 * Contract-package-only (no DB).
 */
import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails } from '@zarel-ai/contract-model/authoring';

function buildYaml(grant: string[]): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-assign',
        'roles:',
        '  - name: inviter',
        'entities:',
        '  - name: invites',
        '    fields:',
        '      - name: id',
        '        type: string',
        'authorization:',
        '  - role: inviter',
        '    grants:',
        ...grant,
    ].join('\n');
}

describe('assign_owner — the per-entity owner-assignment grant', () => {
    const declared = buildYaml([
        '      - on: records/invites',
        '        actions:',
        '          - create: { fields: { kind: all } }',
        '          - assign_owner: {}',
    ]);

    it('parses beside create and survives a round trip', () => {
        const parsed = ContractParser.parse(declared);
        expect(parsed.authorization).toEqual([
            { role: 'inviter', grants: [{ on: 'records/invites', actions: [{ create: { fields: { kind: 'all' } } }, { assign_owner: {} }] }] },
        ]);
        const entity = {
            tenant_name: 'test-tenant-assign',
            name: 'invites',
            fields: [{ name: 'id', field_type: 'string', is_required: false }],
            policies: [],
        } as unknown as EntityWithDetails;
        const yaml = EntitySerializer.toYAML(
            entity, undefined, undefined, undefined, undefined,
            parsed.roles ?? [], undefined, parsed.authorization,
        );
        const reparsed = ContractParser.parse(yaml);
        expect(reparsed.authorization).toEqual(parsed.authorization);
    });

    it('refuses a fields qualifier — there is no field to scope', () => {
        expect(() => ContractParser.parse(buildYaml([
            '      - on: records/invites',
            '        actions:',
            '          - assign_owner:',
            '              fields: { kind: only, only: [{ field: id }] }',
        ]))).toThrow(/qualifier .{0,4}fields.{0,4} is not applicable to .{0,4}assign_owner/);
    });

    it('is not a verb of any other family', () => {
        expect(() => ContractParser.parse(buildYaml([
            '      - on: system',
            '        actions:',
            '          - assign_owner: {}',
        ]))).toThrow(/not a valid action/);
    });

    it('is never a pseudo-role\'s — public is every visitor, owner owns nothing of anyone else\'s', () => {
        for (const role of ['public', 'owner']) {
            const yaml = buildYaml(['      - on: records/invites', '        actions:', '          - assign_owner: {}'])
                .replace('  - role: inviter\n    grants:', `  - role: ${role}\n    grants:`);
            expect(() => ContractParser.parse(yaml)).toThrow(/pseudo-role/);
            const system = buildYaml(['      - on: system', '        actions:', '          - assign_record_owner: {}'])
                .replace('  - role: inviter\n    grants:', `  - role: ${role}\n    grants:`);
            expect(() => ContractParser.parse(system)).toThrow(/pseudo-role/);
        }
    });
});

