// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0102 S5b-a (FR-011) / ADR-0136 — round-trip fidelity for NON-EMPTY grant
 * `when` conditions (the Cat-2 provider bounds on a `system` grant).
 *
 * Parses role-centric YAML → re-serializes via `EntitySerializer.toYAML` →
 * re-parses, and asserts the `when` object survives byte-faithfully.
 */

import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails, AuthorizationConfig } from '@zarel-ai/contract-model/authoring';

const YAML = `spec_version: "1.0"
metadata:
  name: test-tenant-a
roles:
  - name: admin
entities:
  - name: order
    fields:
      - name: id
        type: string
authorization:
  - role: admin
    grants:
      - on: roles
        actions:
          - update: {}
      - on: system
        actions:
          - view_traces: {}
          - manage_credentials:
              conditions:
                llm_providers: [ anthropic, gemini, openai ]
                embedding_providers: [ gemini, openai ]
`;

const EXPECTED: AuthorizationConfig = [
    {
        role: 'admin',
        grants: [
            { on: 'roles', actions: [{ update: {} }] },
            {
                on: 'system',
                actions: [
                    { view_traces: {} },
                    {
                        manage_credentials: { conditions: { llm_providers: ['anthropic', 'gemini', 'openai'], embedding_providers: ['gemini', 'openai'] } },
                    },
                ],
            },
        ],
    },
];

describe('round-trip — non-empty grant when-conditions (S5b-a, FR-011)', () => {
    it('parses the conditioned system grant', () => {
        const parsed = ContractParser.parse(YAML);
        expect(parsed.authorization).toEqual(EXPECTED);
    });

    it('survives serialize → re-parse with the when-conditions intact', () => {
        const parsed = ContractParser.parse(YAML);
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
        // Byte-stable role-centric round-trip (the exporter re-canonicalizes the
        // same grants the migration produced — see the engine idempotency test).
        expect(reparsed.authorization).toEqual(EXPECTED);
    });
});
