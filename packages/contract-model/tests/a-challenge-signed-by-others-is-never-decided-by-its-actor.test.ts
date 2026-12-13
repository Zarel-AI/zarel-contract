// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/** `approved_by: others`: the person the write acts for never counts, and one signer cannot meet `approvers: 2`. */
import { directChallengeIsDecided, mayDecideDirectChallenge, type DirectChallengeTerms } from '../src/domain/types/permission';

const ACTOR = 'person.AAAAAAAAAAAAAAAAAAAAAA';
const SIGNER_A = 'person.BBBBBBBBBBBBBBBBBBBBBB';
const SIGNER_B = 'person.CCCCCCCCCCCCCCCCCCCCCC';
const terms = (quorum: number, signedByOthers: boolean): DirectChallengeTerms => ({
    guard_approver_roles: [['back_office']], guard_quorums: [quorum], policy_version: 'v',
    ...(signedByOthers ? { signed_by_others: true as const } : {}),
});
const as = (user_name: string): { user_name: string; roles: string[] } => ({ user_name, roles: ['back_office'] });

describe('a hold signed by others', () => {
    it('is not decided by its own actor, though the actor holds the signing role', () => {
        const held = { actor: ACTOR, terms: terms(1, true) };
        expect(mayDecideDirectChallenge(held, as(ACTOR))).toBe(false);
        expect(directChallengeIsDecided(held, [as(ACTOR)])).toBe(false);
        expect(directChallengeIsDecided(held, [as(SIGNER_A)])).toBe(true);
    });
    it('needs `approvers` distinct signers: one person cannot satisfy two', () => {
        const held = { actor: ACTOR, terms: terms(2, true) };
        expect(directChallengeIsDecided(held, [as(SIGNER_A), as(SIGNER_A)])).toBe(false);
        expect(directChallengeIsDecided(held, [as(SIGNER_A), as(SIGNER_B)])).toBe(true);
    });
    it('is never decided by the party it was held for either, however they were present', () => {
        const party = { user_name: 'visitor', channel_name: 'whatsapp', party_ref: 'p-1', roles: ['back_office'] };
        const held = { actor: ACTOR, terms: { ...terms(1, true), party_ref: 'p-1', channel_name: 'whatsapp' } };
        expect(directChallengeIsDecided(held, [party])).toBe(false);
        expect(directChallengeIsDecided(held, [as(SIGNER_A)])).toBe(true);
        const unsigned = { actor: ACTOR, terms: { ...terms(1, false), party_ref: 'p-1', channel_name: 'whatsapp' } };
        expect(directChallengeIsDecided(unsigned, [party])).toBe(true);
    });
    it('keeps the old rule without the flag: the actor decides alone', () => {
        expect(directChallengeIsDecided({ actor: ACTOR, terms: terms(1, false) }, [{ user_name: ACTOR, roles: [] }])).toBe(true);
    });
});
