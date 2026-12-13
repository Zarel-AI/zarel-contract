// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The `authorization:` passes read pairs of declarations a fragment may hold one half of, so
 * a publish judges them over the contract it leaves (`authorizationViolations`) and its document
 * defers them. A pseudo-role on a config grant is what the grant itself says, so the document is
 * judged by that whatever the option says.
 */
import { ValidationError } from '@zarel-ai/core';
import { authorizationViolations, validateContract } from '../src/parser/contract-validator';
import { SystemContractSchema, type SystemContract } from '../src/parser/contract-schema';

const parsed = (extra: Record<string, unknown>): SystemContract => SystemContractSchema.parse({
    entities: [{ name: 'tickets', fields: [{ name: 'title', type: 'string' }] }],
    ...extra,
});

/** A config grant to a role only storage declares. */
const grantToStoredRole = (): SystemContract => parsed({
    authorization: [{ role: 'editor', grants: [{ on: 'entities', actions: [{ read: {} }] }] }],
});

/** An automatic role in the document that approves a section. */
const approvingAutoRole = (): SystemContract => parsed({
    roles: [{ name: 'newcomer', auto_assign: true }],
    authorization: [{ role: 'newcomer', grants: [{ on: 'entities', actions: [{ read: {} }, { approve: {} }] }] }],
});

/** A check asking others, whose signer holds `approve` only in storage. */
const guardWithStoredGrant = (): SystemContract => parsed({
    entities: [{
        name: 'tickets',
        fields: [{ name: 'title', type: 'string' }],
        checks: [{ name: 'big', on: [{ kind: 'verb', verb: 'update' }], expression: 'title != ""', approved_by: 'others', message: 'big' }],
    }],
    roles: [{ name: 'manager' }],
});

describe('a document is refused by these only when nothing stands behind it', () => {
    it.each<[string, () => SystemContract, RegExp]>([
        ['a config grant naming no role', grantToStoredRole, /authorization\[0\]\.role/],
        ['an automatic role that approves', approvingAutoRole, /auto_assign and approves/],
        ['a confirm guard nobody can satisfy', guardWithStoredGrant, /no role is granted `approve`/],
    ])('%s: refused on the document, deferred to the stored contract', (_name, contract, refusal) => {
        const document = contract();
        expect(() => validateContract(document)).toThrow(ValidationError);
        expect(() => validateContract(document, { effectiveContractRules: 'deferred' })).not.toThrow();
        expect(authorizationViolations(document as never).join(' ')).toMatch(refusal);
    });

    it('a pseudo-role on a config grant is refused on the document whatever the option says', () => {
        const document = parsed({ authorization: [{ role: 'public', grants: [{ on: 'entities', actions: [{ read: {} }] }] }] });
        let refused: unknown;
        try { validateContract(document, { effectiveContractRules: 'deferred' }); } catch (e) { refused = e; }
        expect(refused).toBeInstanceOf(ValidationError);
        expect((refused as ValidationError).errors.join(' ')).toMatch(/must not use pseudo role 'public'/);
    });

    it('every refusal of a contract is reported, not only the first pass\'s', () => {
        const violations = authorizationViolations({
            roles: [{ name: 'newcomer', auto_assign: true }],
            authorization: [
                { role: 'nobody', grants: [{ on: 'roles', actions: [{ read: {} }] }] },
                { role: 'newcomer', grants: [{ on: 'entities', actions: [{ approve: {} }] }] },
            ],
            entities: [{ name: 'tickets', checks: [{ name: 'big', on: [{ kind: 'verb', verb: 'update' }], approved_by: 'others' }] }],
        } as never);
        expect(violations).toHaveLength(3);
    });
});
