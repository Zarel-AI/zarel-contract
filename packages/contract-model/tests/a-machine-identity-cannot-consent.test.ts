// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The one predicate for an identity that cannot consent.
 *
 * The floor reads `isMachineIdentity` to hold such an actor's guarded write for a person instead of
 * handing it a token. It is not
 * `isPersonIdentity` alone: a party's `user_name` is `anonymous`, and a party is a person who is asked.
 */
import { isMachineIdentity } from '../src/domain/types/permission';
import { extractPendingPersonDecision } from '../src/domain/confirmation';

const PERSON = 'person.AAAAAAAAAAAAAAAAAAAAAA';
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
