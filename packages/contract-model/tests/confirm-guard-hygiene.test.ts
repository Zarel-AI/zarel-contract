// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A go-ahead must be decidable: a check declaring `approved_by: others` holds a write for signatures, and who
 * signs is an `approve` grant naming the check. With none, the held write would wait for ever, so the contract is refused.
 * A timed transition is taken by the clock with nobody present, so no check may ask a person on it.
 */

import { validateConfirmGuardHygiene } from '../src/parser/contract-validator-confirm-guards';
import type { SystemContract } from '../src/parser/contract-schema';

/** A contract with one entity, one check, and whatever grants the case needs. */
function contractWith(opts: {
    readonly check: Record<string, unknown>;
    readonly grants: ReadonlyArray<{ role: string; on: string; actions: unknown[] }>;
    readonly transitions?: ReadonlyArray<Record<string, unknown>>;
}): SystemContract {
    return {
        entities: [{
            name: 'claims',
            fields: [{ name: 'approved_amount', type: 'number' }, { name: 'status', type: 'enum', transitions: opts.transitions ?? [] }],
            checks: [opts.check],
        }],
        roles: [{ name: 'adjuster' }, { name: 'auditor' }],
        authorization: opts.grants.map((g) => ({ role: g.role, grants: [{ on: g.on, actions: g.actions }] })),
    } as unknown as SystemContract;
}

const SIGN_CHECK = { name: 'sign_high_value', on: [{ kind: 'verb', verb: 'update' }], expression: 'approved_amount > 10000', approved_by: 'others', message: 'sign_high_value' };

describe('a check held for signatures names a role that can sign it', () => {
    it('accepts one an `approve` grant names, and one a grant naming no check covers', () => {
        for (const approve of [{ approve: { transitions: { kind: 'none' }, checks: { kind: 'only', only: ['sign_high_value'] } } }, { approve: { checks: { kind: 'all' }, transitions: { kind: 'all' } } }]) {
            expect(validateConfirmGuardHygiene(contractWith({
                check: SIGN_CHECK,
                grants: [{ role: 'auditor', on: 'records/claims', actions: [approve] }],
            }))).toEqual([]);
        }
    });

    it('REJECTS one no role is granted `approve` for — nobody could ever sign it', () => {
        const errors = validateConfirmGuardHygiene(contractWith({
            check: SIGN_CHECK,
            grants: [{ role: 'adjuster', on: 'records/claims', actions: [{ update: { fields: { kind: 'all' } } }] }],
        }));
        expect(errors).toEqual([expect.stringContaining('Check \'claims.sign_high_value\' declares `approved_by: others` and no role is granted `approve`')]);
    });

    it('REJECTS one whose only `approve` grant names another check', () => {
        expect(validateConfirmGuardHygiene(contractWith({
            check: SIGN_CHECK,
            grants: [{ role: 'auditor', on: 'records/claims', actions: [{ approve: { transitions: { kind: 'none' }, checks: { kind: 'only', only: ['another'] } } }] }],
        }))).toHaveLength(1);
    });
});

describe('the rule binds only where it means something', () => {
    it.each(['nobody', 'actor', undefined])('asks no signer of a check that is approved_by %s', (approvedBy) => {
        expect(validateConfirmGuardHygiene(contractWith({
            check: { ...SIGN_CHECK, ...(approvedBy === undefined ? {} : { approved_by: approvedBy }), ...(approvedBy === undefined ? { approved_by: undefined } : {}) },
            grants: [],
        }))).toEqual([]);
    });

    it('is silent on a contract with no checks at all', () => {
        expect(validateConfirmGuardHygiene({ entities: [], roles: [], authorization: [] } as unknown as SystemContract)).toEqual([]);
    });
});

describe('a timed transition asks nobody', () => {
    const timed = [{ from: 'open', to: 'stale', after: { kind: 'span', span: 'P1D' } }];
    const grants = [{ role: 'adjuster', on: 'records/claims', actions: [{ update: { fields: { kind: 'all' } } }] }];

    it.each(['actor', 'others'])('REJECTS a check approved_by %s on the transition the clock takes', (approved_by) => {
        const errors = validateConfirmGuardHygiene(contractWith({
            check: { name: 'ask_stale', on: [{ kind: 'transition', transition: 'status.open->stale' }], approved_by, message: 'ask_stale' },
            grants: [...grants, { role: 'auditor', on: 'records/claims', actions: [{ approve: { transitions: { kind: 'all' }, checks: { kind: 'all' } } }] }],
            transitions: timed,
        }));
        expect(errors.join('\n')).toContain('Check \'claims.ask_stale\' asks a person on \'status.open->stale\', a timed transition');
    });

    it('control: a check that asks nobody on it is admitted by this rule', () => {
        const errors = validateConfirmGuardHygiene(contractWith({
            check: { name: 'deny_stale', on: [{ kind: 'transition', transition: 'status.open->stale' }], expression: 'false', message: 'deny_stale' },
            grants,
            transitions: timed,
        }));
        expect(errors.join('\n')).not.toContain('asks a person');
    });
});
