// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0120 §6 — contract-schema cross-field belt for `flow` event-effects (T009).
 *
 * A `flow` effect's `as_role` may only name a role declared `assumable: true`,
 * and its `start` must be a declared flow. Both are enforced in the
 * SystemContractSchema superRefine (the same validator as every other write).
 * Pseudo-role rejection (owner/public) is covered at the field level in
 * event-schemas.test.ts.
 */

import { SystemContractSchema } from '../src/parser/contract-schema';

function contractWithFlowEffect(asRole: string, start: string): Record<string, unknown> {
    return {
        metadata: { name: 'test-tenant' },
        roles: [
            { name: 'admin' },
            { name: 'provisioning', assumable: true },
        ],
        entities: [{
            name: 'users',
            fields: [{ name: 'email', type: 'string', required: true }],
        }],
        events: {
            rules: [{
                name: 'provision_self_registration',
                on: 'record.created',
                entity: 'users',
                do: [{ type: 'flow', start, as_role: asRole, payload: { user_id: '{{record.id}}' } }],
            }],
        },
    };
}

describe('flow event-effect cross-field belt (ADR-0120 §6)', () => {
    it('rejects an as_role that is declared but NOT assumable', () => {
        // `admin` exists but lacks `assumable: true`.
        const result = SystemContractSchema.safeParse(contractWithFlowEffect('admin', 'register_provisioning'));
        expect(result.success).toBe(false);
        if (!result.success) {
            const issue = result.error.issues.find(i => i.path.includes('as_role'));
            expect(issue).toBeDefined();
            expect(issue?.message).toMatch(/assumable/);
        }
    });

    it('rejects a flow effect whose start is not a declared flow', () => {
        // `provisioning` is assumable (as_role passes), so only `start` fails.
        const result = SystemContractSchema.safeParse(contractWithFlowEffect('provisioning', 'no_such_flow'));
        expect(result.success).toBe(false);
        if (!result.success) {
            const asRoleIssue = result.error.issues.find(i => i.path.includes('as_role'));
            expect(asRoleIssue).toBeUndefined();
            const startIssue = result.error.issues.find(i => i.path.includes('start'));
            expect(startIssue).toBeDefined();
            // ADR-0138 FR-011: the belt now reports through the shared carrier, so the
            // REFERENCING path leads — this is the seam that actually fires for
            // `do[].start` (it runs during parse, before validateContract).
            expect(startIssue?.message).toMatch(
                /events\.rules\[0\]\.do\[0\]\.start \(event rule 'provision_self_registration'\): 'no_such_flow' does not resolve in 'flows'/,
            );
        }
    });
});
