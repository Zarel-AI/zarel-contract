// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The one predicate for an identity that cannot consent, and the decision it refuses.
 *
 * The floor reads `isMachineIdentity` to hold such an actor's guarded write for a person instead of
 * handing it a token; `mayDecideDirectChallenge` reads it to refuse such an actor's decision. It is not
 * `isPersonIdentity` alone: a party's `user_name` is `anonymous`, and a party is a person who is asked.
 */
import { isMachineIdentity, mayDecideDirectChallenge, type DirectChallengeTerms } from '../src/domain/types/permission';
import { extractPendingPersonDecision } from '../src/domain/confirmation';

const PERSON = 'person.AAAAAAAAAAAAAAAAAAAAAA';
const OTHER_PERSON = 'person.BBBBBBBBBBBBBBBBBBBBBB';
const PARTY = { user_name: 'anonymous', channel_name: 'web', party_ref: 'a'.repeat(64) };

describe('isMachineIdentity', () => {
    it.each([
        ['an API key', { user_name: 'ci@api-key' }, true],
        ['an in-process system actor', { user_name: 'system:retention' }, true],
        ['a name no token carries', { user_name: 'alice' }, true],
        ['a person', { user_name: PERSON }, false],
        ['a party, whose user_name is anonymous', PARTY, false],
    ])('%s → %s', (_who, actor, machine) => {
        expect(isMachineIdentity(actor)).toBe(machine);
    });
});

describe('mayDecideDirectChallenge reads it', () => {
    const heldForAKey = { actor: 'ci@api-key', terms: { guard_approver_roles: [['platform_admin']], guard_quorums: [1], policy_version: 'v' } satisfies DirectChallengeTerms };

    it('a person holding a role of every guard decides a key\'s hold', () => {
        expect(mayDecideDirectChallenge(heldForAKey, { user_name: PERSON, roles: ['platform_admin'] })).toBe(true);
    });

    it('a person without one does not', () => {
        expect(mayDecideDirectChallenge(heldForAKey, { user_name: PERSON, roles: [] })).toBe(false);
    });

    it('the key itself decides nothing, holding the role or not', () => {
        expect(mayDecideDirectChallenge(heldForAKey, { user_name: 'ci@api-key', roles: ['platform_admin'] })).toBe(false);
    });

    it('another key decides nothing either', () => {
        expect(mayDecideDirectChallenge(heldForAKey, { user_name: 'other@api-key', roles: ['platform_admin'] })).toBe(false);
    });

    it('a party decides no hold that is not its own pair, holding the role or not', () => {
        expect(mayDecideDirectChallenge(heldForAKey, { ...PARTY, roles: ['platform_admin'] })).toBe(false);
    });

    it('CONTROL — the person a hold acts for decides it with no role', () => {
        expect(mayDecideDirectChallenge({ actor: OTHER_PERSON, terms: { guard_approver_roles: [[]], guard_quorums: [1], policy_version: 'v' } }, { user_name: OTHER_PERSON, roles: [] })).toBe(true);
    });
});

describe('extractPendingPersonDecision', () => {
    it('reads the marker off a tool result, bare or under `data`', () => {
        const pending = { _pending_person_decision: true, id: 'c-1', prompt: 'p', guards: [{ name: 'g', prompt: 'p' }], expires_at: 't' };
        expect(extractPendingPersonDecision(pending)).toEqual(pending);
        expect(extractPendingPersonDecision({ success: true, data: pending })).toEqual(pending);
    });

    it('the marker alone decides it: a malformed id never turns a held write into a written one', () => {
        expect(extractPendingPersonDecision({ data: { _pending_person_decision: true, id: 42 } })).toMatchObject({ _pending_person_decision: true, id: '' });
    });

    it('CONTROL — a written record is no pending decision', () => {
        expect(extractPendingPersonDecision({ success: true, data: { id: 7 } })).toBeUndefined();
    });
});
