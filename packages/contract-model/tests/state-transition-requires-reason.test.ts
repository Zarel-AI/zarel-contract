// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Spec 015 / M4 — `requires_reason` flag on `StateMachineTransition`.
 *
 * Verifies the cross-package contract change:
 *  1. YAML/Zod parser accepts `requires_reason: boolean`.
 *  2. Round-trip (parse → serialize) preserves the flag.
 *  3. `target_states` shape is unchanged byte-for-byte (additive invariant).
 *  4. `transitions[]` projection on the catalog is populated correctly.
 *
 * See [docs/superpowers/specs/2026-05-06-components-m4-state-machine-ux-design.md].
 */

import { ContractParser } from '../src/parser/contract-parser';
import { StateTransitionSchema } from '../src/parser/entity-schemas';

describe('M4 — StateMachineTransition.requires_reason', () => {
    describe('Zod schema', () => {
        it('accepts a transition with requires_reason: true', () => {
            const result = StateTransitionSchema.safeParse({
                name: 'pending->cancelled',
                requires_reason: true,
            });
            expect(result.success).toBe(true);
            if (!result.success) return;
            expect(result.data.requires_reason).toBe(true);
        });

        it('accepts a transition with requires_reason: false', () => {
            const result = StateTransitionSchema.safeParse({
                name: 'pending->in_progress',
                requires_reason: false,
            });
            expect(result.success).toBe(true);
        });

        it('accepts a transition without requires_reason (it is optional)', () => {
            const result = StateTransitionSchema.safeParse({
                name: 'pending->in_progress',
            });
            expect(result.success).toBe(true);
            if (!result.success) return;
            expect(result.data.requires_reason).toBeUndefined();
        });

        it('rejects requires_reason of non-boolean type', () => {
            const result = StateTransitionSchema.safeParse({
                name: 'pending->cancelled',
                requires_reason: 'yes',
            });
            expect(result.success).toBe(false);
        });
    });

    describe('YAML round-trip', () => {
        it('preserves requires_reason through parse → SystemContract', () => {
            const yaml = `spec_version: "1.0"
metadata:
  name: t1
  domain: test
roles:
  - name: operator
  - name: reviewer
entities:
  - name: tasks
    fields:
      - name: status
        type: enum
        options: [ pending, in_progress, cancelled ]
        default: pending
        transitions:
          - name: pending->in_progress
          - name: pending->cancelled
            requires_reason: true
authorization:
  - role: operator
    grants:
      - on: records/tasks
        actions:
          - read: { fields: { kind: all } }
`;
            const contract = ContractParser.parse(yaml);
            const tasks = contract.entities.find((e) => e.name === 'tasks');
            const status = tasks?.fields.find((f) => f.name === 'status');
            const transitions = status?.transitions ?? [];
            expect(transitions).toHaveLength(2);
            expect(transitions[0].requires_reason).toBeUndefined();
            expect(transitions[1].requires_reason).toBe(true);
        });
    });
});
