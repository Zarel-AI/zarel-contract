// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `answer` on `flows/instances` and on `flows/instances/<flow>` — the authority to answer a flow callback of
 * a run the caller did not start, which resumes that run on the payload it sends: on every flow, or on the
 * one the path names. A named role may hold it (the role of the tenant key an external system answers with);
 * a pseudo-role never: `public` is every visitor, so granting it there would let an anonymous session resume
 * anyone's run on a payload of its choosing.
 *
 * Contract-package-only (no DB). The DDL holds the same line (`chk_runtime_grant_not_pseudo` on the
 * collection, `chk_fp_answer_not_pseudo` on one flow).
 */
import { ContractParser } from '../src/authoring';

function contractGranting(role: string, onPath: string): string {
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
        `      - on: ${onPath}`,
        '        actions:',
        '          - answer: {}',
    ].join('\n');
}

describe.each(['flows/instances', 'flows/instances/onboarding'])('answer on %s — the grant an answering key holds', (onPath) => {
    it('a named role may hold it — the control', () => {
        expect(() => ContractParser.parse(contractGranting('kyc_provider', onPath))).not.toThrow();
    });

    it.each(['public', 'owner'])('is never the %s pseudo-role\'s', (role) => {
        expect(() => ContractParser.parse(contractGranting(role, onPath)))
            .toThrow(/answer.{0,4} resumes a run someone else started, which a pseudo-role/);
    });
});
