// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-001 gate — the pseudo-roles `owner` / `public` take a transition through an `update` grant.
 *
 * Who takes a transition is an `update` grant whose state field carries `transitions:`, so a grant naming `owner` or `public` must be accepted as a
 * declared role is. (A role no declaration names is refused where a document's grants are judged, at the import seam.)
 */

import { ContractParser } from '../src/parser/contract-parser';

function contractWithTransitionGrantTo(role: string): string {
    return `
spec_version: "1.0"
metadata:
  name: t1
  domain: test
roles:
  - name: operator
entities:
  - name: tasks
    fields:
      - name: status
        type: enum
        options: [pending, in_progress]
        default: pending
        transitions:
          - name: pending->in_progress
authorization:
  - role: ${role}
    grants:
      - on: records/tasks
        actions:
          - read: { fields: { kind: all } }
          - update:
              fields:
                kind: only
                only:
                  - field: status
                    transitions:
                      kind: only
                      only:
                        - transition: pending->in_progress
`;
}

describe('QI-001 — a transition grant admits pseudo-roles', () => {
    it.each(['owner', 'public', 'operator'])('accepts an `update` grant with `transitions` for `%s`', (role) => {
        expect(() => ContractParser.parse(contractWithTransitionGrantTo(role))).not.toThrow();
    });
});
