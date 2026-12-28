// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `update` on `audit/refusals` — the authority to mark a refused write as a case every later proposal of
 * the contract is run against. A named role may hold it; a pseudo-role never: `public` is every visitor, and an
 * approval waits for the run of what they marked.
 *
 * Contract-package-only (no DB). The DDL holds the same line (`chk_runtime_grant_not_pseudo`).
 */
import { ContractParser } from '../src/authoring';

function contractGranting(role: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-cases',
        'roles:',
        '  - name: reviewer',
        'entities:',
        '  - name: notes',
        '    fields:',
        '      - name: title',
        '        type: string',
        'authorization:',
        `  - role: ${role}`,
        '    grants:',
        '      - on: audit/refusals',
        '        actions:',
        '          - update: {}',
    ].join('\n');
}

describe('update on audit/refusals — the grant whoever marks a refused write holds', () => {
    it('a named role may hold it — the control', () => {
        expect(() => ContractParser.parse(contractGranting('reviewer'))).not.toThrow();
    });

    it.each(['public', 'owner'])('is never the %s pseudo-role\'s', (role) => {
        expect(() => ContractParser.parse(contractGranting(role)))
            .toThrow(/update.{0,4} decides what every change of the contract is judged on, which a pseudo-role/);
    });
});
