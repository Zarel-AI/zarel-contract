// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `import_tenant_data` on `system` — the authority to import a tenant snapshot, whose `clean` mode
 * deletes every record of the tenant first. A named role may hold it; a pseudo-role never: `public`
 * is every visitor, so granting it there would let an anonymous session empty the tenant.
 *
 * Contract-package-only (no DB).
 */
import { ContractParser } from '../src/authoring';

function contractGranting(role: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-import',
        'roles:',
        '  - name: data_steward',
        'entities:',
        '  - name: notes',
        '    fields:',
        '      - name: title',
        '        type: string',
        'authorization:',
        `  - role: ${role}`,
        '    grants:',
        '      - on: system',
        '        actions:',
        '          - import_tenant_data: {}',
    ].join('\n');
}

describe('import_tenant_data — the snapshot-import grant', () => {
    it('a named role may hold it — the control', () => {
        expect(() => ContractParser.parse(contractGranting('data_steward'))).not.toThrow();
    });

    it.each(['public', 'owner'])('is never the %s pseudo-role\'s', (role) => {
        expect(() => ContractParser.parse(contractGranting(role)))
            .toThrow(/import_tenant_data.{0,4} empties or restores the whole tenant, which a pseudo-role/);
    });
});
