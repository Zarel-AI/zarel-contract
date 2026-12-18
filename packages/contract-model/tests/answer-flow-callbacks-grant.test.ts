// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `answer_flow_callbacks` on `system` — the authority to answer a flow callback of a run the caller did
 * not start, which resumes that run on the payload it sends. A named role may hold it (the role of the
 * tenant key an external system answers with); a pseudo-role never: `public` is every visitor, so granting
 * it there would let an anonymous session resume anyone's run on a payload of its choosing.
 *
 * Contract-package-only (no DB). The DDL holds the same line (`chk_sp_answer_not_pseudo`).
 */
import { ContractParser } from '../src/authoring';

function contractGranting(role: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-answers',
        'roles:',
        '  - name: kyc_provider',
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
        '          - answer_flow_callbacks: {}',
    ].join('\n');
}

describe('answer_flow_callbacks — the grant an answering key holds', () => {
    it('a named role may hold it — the control', () => {
        expect(() => ContractParser.parse(contractGranting('kyc_provider'))).not.toThrow();
    });

    it.each(['public', 'owner'])('is never the %s pseudo-role\'s', (role) => {
        expect(() => ContractParser.parse(contractGranting(role)))
            .toThrow(/answer_flow_callbacks.{0,4} resumes a run someone else started, which a pseudo-role/);
    });
});
