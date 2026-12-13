// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0149 D10 — `approve` joins `read` and `update` on a contract section. An approver approves
 * what they can read, so `approve` without `read` on the same section is refused, and whether a
 * publication may go live is not conditional, so `approve` takes no `when`.
 *
 * A document states each grant whole, so `AuthorizationSchema` refuses `approve` without `read`. The
 * HTTP grant routes' PATCH merges into the stored grant, so their body is judged per statement, and
 * the database holds the rule over what any write leaves (ZA012), which is measured in data-access.
 */

import { AuthorizationSchema, grantStatementsSchema } from '../src/parser/authorization-schemas';
import { validateAutoAssignedRolesApproveNothing } from '../src/parser/contract-validator';

const errorsOf = (actions: unknown[]): string[] => {
    const result = AuthorizationSchema.safeParse([{ role: 'approver', grants: [{ on: 'authorization', actions }] }]);
    return result.success ? [] : result.error.issues.map((i) => i.message);
};

describe('approve on a contract section', () => {
    it('is accepted beside read', () => {
        expect(errorsOf([{ read: {} }, { approve: {} }])).toEqual([]);
        expect(errorsOf([{ read: {} }, { update: {} }, { approve: {} }])).toEqual([]);
    });

    it('is refused without read, naming the section', () => {
        expect(errorsOf([{ approve: {} }])).toEqual(['"approve" on "authorization" needs "read" on it too: an approver approves what they can read']);
        expect(errorsOf([{ update: {} }, { approve: {} }])).toHaveLength(1);
    });

    // The HTTP door's PATCH merges actions into the grant already stored, so `[approve]` there may
    // complete a stored `read`: its body is judged per statement, and what it leaves stored is held
    // by the database at commit (ZA012, data-access's `an-approver-can-read-the-section`).
    it('is judged per statement through the HTTP grant routes, whose PATCH completes a stored grant', () => {
        expect(grantStatementsSchema('config', 'entities').safeParse([{ approve: {} }]).success).toBe(true);
        expect(grantStatementsSchema('config', 'entities').safeParse([{ read: {} }, { approve: {} }]).success).toBe(true);
    });

    it('takes no `when`, nor does any config grant', () => {
        expect(errorsOf([{ read: {} }, { approve: { when: 'urgent' } }])).toContain('qualifier "when" is not applicable to a config on-path');
    });

    it('is an action of a contract section and, now, of a record (who decides a transition\'s or a check\'s approval)', () => {
        const result = AuthorizationSchema.safeParse([{ role: 'approver', grants: [{ on: 'records/tickets', actions: [{ approve: { transitions: { kind: 'all' }, checks: { kind: 'all' } } }] }] }]);
        expect(result.success).toBe(true);
        expect(AuthorizationSchema.safeParse([{ role: 'approver', grants: [{ on: 'flows/f', actions: [{ approve: {} }] }] }]).success).toBe(false);
    });
});

describe('a role every person holds', () => {
    // The validator reads the document's `roles` and `authorization`, nothing else.
    const contract = (autoAssign: boolean, actions: ReadonlyArray<Record<string, unknown>>): Parameters<typeof validateAutoAssignedRolesApproveNothing>[0] => ({
        roles: [{ name: 'reviewer', auto_assign: autoAssign }],
        authorization: [{ role: 'reviewer', grants: [{ on: 'authorization', actions }] }],
    }) as unknown as Parameters<typeof validateAutoAssignedRolesApproveNothing>[0];

    it('may not approve the contract', () => {
        expect(() => validateAutoAssignedRolesApproveNothing(contract(true, [{ read: {} }, { approve: {} }])))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Role 'reviewer' is auto_assign and approves 'authorization'/)]) }));
    });

    it('may read it, and a role nobody receives automatically may approve it', () => {
        expect(() => validateAutoAssignedRolesApproveNothing(contract(true, [{ read: {} }, { update: {} }]))).not.toThrow();
        expect(() => validateAutoAssignedRolesApproveNothing(contract(false, [{ read: {} }, { approve: {} }]))).not.toThrow();
    });
});
