// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A key's held write honours each guard's quorum: a direct challenge is decided once EVERY
 * guard has `quorum` distinct deciders holding one of its roles, and the same person twice counts once.
 */
import { directChallengeIsDecided, type DirectChallengeTerms } from '../src/domain/types/permission';

const PERSON_A = 'person.AAAAAAAAAAAAAAAAAAAAAA';
const PERSON_B = 'person.BBBBBBBBBBBBBBBBBBBBBB';
const PERSON_C = 'person.CCCCCCCCCCCCCCCCCCCCCC';

interface HeldChallenge {
    readonly actor: string;
    readonly terms: DirectChallengeTerms;
}

const held = (roles: string[][], quorums: number[]): HeldChallenge => ({
    actor: 'ci@api-key',
    terms: { guard_approver_roles: roles, guard_quorums: quorums, policy_version: 'v' } satisfies DirectChallengeTerms,
});

describe('directChallengeIsDecided', () => {
    it('quorum 2 with one decider is undecided', () => {
        expect(directChallengeIsDecided(held([['r']], [2]), [{ user_name: PERSON_A, roles: ['r'] }])).toBe(false);
    });

    it('quorum 2 with two distinct deciders is decided', () => {
        expect(directChallengeIsDecided(held([['r']], [2]), [{ user_name: PERSON_A, roles: ['r'] }, { user_name: PERSON_B, roles: ['r'] }])).toBe(true);
    });

    it('the same decider twice counts once', () => {
        expect(directChallengeIsDecided(held([['r']], [2]), [{ user_name: PERSON_A, roles: ['r'] }, { user_name: PERSON_A, roles: ['r'] }])).toBe(false);
    });

    it('a decider holding no role of the guard counts for nothing', () => {
        expect(directChallengeIsDecided(held([['r']], [2]), [{ user_name: PERSON_A, roles: ['r'] }, { user_name: PERSON_B, roles: ['other'] }])).toBe(false);
    });

    it('quorum 1 is decided by one decider holding the role', () => {
        expect(directChallengeIsDecided(held([['r']], [1]), [{ user_name: PERSON_A, roles: ['r'] }])).toBe(true);
    });

    it('every guard needs its own quorum; one decider holding both guards\' roles counts for each', () => {
        const two = held([['r'], ['s']], [2, 1]);
        expect(directChallengeIsDecided(two, [{ user_name: PERSON_A, roles: ['r', 's'] }])).toBe(false);
        expect(directChallengeIsDecided(two, [{ user_name: PERSON_A, roles: ['r', 's'] }, { user_name: PERSON_B, roles: ['r'] }])).toBe(true);
        expect(directChallengeIsDecided(two, [{ user_name: PERSON_A, roles: ['r'] }, { user_name: PERSON_B, roles: ['r'] }])).toBe(false);
        expect(directChallengeIsDecided(two, [{ user_name: PERSON_A, roles: ['r'] }, { user_name: PERSON_B, roles: ['r'] }, { user_name: PERSON_C, roles: ['s'] }])).toBe(true);
    });

    it('the person the write acts for decides alone, as mayDecideDirectChallenge lets them', () => {
        expect(directChallengeIsDecided({ ...held([[]], [2]), actor: PERSON_A }, [{ user_name: PERSON_A, roles: [] }])).toBe(true);
    });

    it('a party\'s own pair decides alone', () => {
        const party = { user_name: 'anonymous', channel_name: 'web', party_ref: 'p1', roles: [] };
        const terms = { guard_approver_roles: [[]], guard_quorums: [2], policy_version: 'v', channel_name: 'web', party_ref: 'p1' };
        expect(directChallengeIsDecided({ actor: 'anonymous', terms }, [party])).toBe(true);
    });

    it('a guard whose quorum the terms do not state is satisfied by no one, never by one', () => {
        const unstated = { actor: 'ci@api-key', terms: { guard_approver_roles: [['r']], guard_quorums: [], policy_version: 'v' } };
        expect(directChallengeIsDecided(unstated, [{ user_name: PERSON_A, roles: ['r'] }, { user_name: PERSON_B, roles: ['r'] }])).toBe(false);
    });

    it('a challenge with no guard has no decider', () => {
        expect(directChallengeIsDecided(held([], []), [{ user_name: PERSON_A, roles: ['r'] }])).toBe(false);
    });
});
