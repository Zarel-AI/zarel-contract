// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `actorPartyOf` — the both-or-neither party seam (ADR-0133 §B.5, QI-003).
 *
 * The invariant is enforced in three places on purpose: the REST edge validator that
 * puts it on the token, this derivation, and the `chk_gke_party_pair` DB CHECK.
 * These tests cover THIS one, and specifically its refusal — a derivation that
 * silently degrades a half pair is indistinguishable from one that never fires.
 */

import { actorPartyOf } from '../src/domain/actor-party';

const REF = 'a'.repeat(64);

describe('actorPartyOf', () => {
    it('returns the pair when both halves are present', () => {
        expect(actorPartyOf({ party_ref: REF, channel_name: 'desk' }))
            .toEqual({ party_ref: REF, channel_name: 'desk' });
    });

    it('returns undefined when neither is present — a named actor has no party', () => {
        expect(actorPartyOf({})).toBeUndefined();
        expect(actorPartyOf({ party_ref: undefined, channel_name: undefined })).toBeUndefined();
    });

    it.each([
        ['a pseudonym with no channel', { party_ref: REF }],
        ['a channel with no pseudonym', { channel_name: 'desk' }],
    ])('THROWS on half a pair (%s) rather than degrading to one answer or the other', (_label, half) => {
        // Both silent alternatives are wrong in opposite directions, which is why
        // this throws instead of choosing one: returning `undefined` discards an
        // identity that IS present, and filling the gap invents one that is written
        // to append-only evidence. A half pair means the REST edge validator was bypassed,
        // and that should be loud.
        expect(() => actorPartyOf(half)).toThrow(/half a party identity/);
    });

    it('names WHICH half was missing, so the caller is not left guessing', () => {
        // A thrown error that says only "invalid" sends the reader back to the code.
        expect(() => actorPartyOf({ party_ref: REF }))
            .toThrow(/party_ref present, channel_name absent or empty/);
        expect(() => actorPartyOf({ channel_name: 'desk' }))
            .toThrow(/party_ref absent or empty, channel_name present/);
    });

    it.each([
        ['an empty pseudonym', { party_ref: '', channel_name: 'desk' }],
        ['an empty channel', { party_ref: REF, channel_name: '' }],
    ])('treats %s as ABSENT, so all four layers agree', (_label, half) => {
        // This test previously asserted the OPPOSITE — that `''` is preserved,
        // "a value, not an absence". That was wrong by measurement, not by taste:
        // `sessionOwnerId` collapses an empty pseudonym to `user:anonymous`, which
        // `canSeeOriginatedRow` refuses, so preserving it produced a row that looked
        // populated at three layers and was refused at the fourth. The visitor was
        // denied its own trace while the evidence appeared to name it.
        //
        // Empty is now absent everywhere: here, in `chk_gke_party_pair`
        // (`nullif(...,'')`), in `pickAnchor`, and in `sessionOwnerId`. Half a pair
        // still THROWS rather than degrading — an empty half is a half.
        expect(() => actorPartyOf(half)).toThrow(/half a party identity/);
    });

    it('reports an empty half as "absent or empty", not as present', () => {
        expect(() => actorPartyOf({ party_ref: '', channel_name: 'desk' }))
            .toThrow(/party_ref absent or empty, channel_name present/);
    });

    it('returns undefined when BOTH halves are empty — not a throw', () => {
        // Both-empty is the no-party case, not the broken-invariant case.
        expect(actorPartyOf({ party_ref: '', channel_name: '' })).toBeUndefined();
    });
});
