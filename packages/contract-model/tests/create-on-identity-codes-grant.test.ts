// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `create` on `identity/codes` (ADR-0147 phase 2b, ADR-0157) — the authority to issue a code that sets
 * another person's password: an invitation, or a reset. A named role may hold it; a pseudo-role
 * never: `public` is every visitor, so granting it there would let an anonymous session reset anyone.
 *
 * Contract-package-only (no DB). The DDL holds the same line (`chk_runtime_grant_not_pseudo`).
 */
import { ContractParser } from '../src/authoring';

function contractGranting(role: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-codes',
        'roles:',
        '  - name: people_admin',
        'entities:',
        '  - name: notes',
        '    fields:',
        '      - name: title',
        '        type: string',
        'authorization:',
        `  - role: ${role}`,
        '    grants:',
        '      - on: identity/codes',
        '        actions:',
        '          - create: {}',
    ].join('\n');
}

describe('create on identity/codes — the credential-code grant', () => {
    it('a named role may hold it — the control', () => {
        expect(() => ContractParser.parse(contractGranting('people_admin'))).not.toThrow();
    });

    it.each(['public', 'owner'])('is never the %s pseudo-role\'s', (role) => {
        expect(() => ContractParser.parse(contractGranting(role)))
            .toThrow(/create.{0,4} sets another person's password, which a pseudo-role/);
    });
});
