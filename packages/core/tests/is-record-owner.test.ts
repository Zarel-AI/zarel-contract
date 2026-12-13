// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    isRecordOwner,
    ownerFilterOf,
    ownerIdOf,
    parseOwnerId,
    isPartyOwnerName,
    PARTY_OWNER_ID_PATTERN,
    type OwnerId,
} from '../src/is-record-owner';

const REF_A = 'a'.repeat(64);
const REF_B = 'b'.repeat(64);
const partyA = { user_name: 'anonymous', channel_name: 'desk', party_ref: REF_A };
const partyB = { user_name: 'anonymous', channel_name: 'desk', party_ref: REF_B };

describe('ownerIdOf — who an actor is, as an owner', () => {
    it('a named principal owns as its user_name, unchanged', () => {
        expect(ownerIdOf({ user_name: 'alice@example.com' })).toBe('alice@example.com');
    });

    it('a party owns as its channel-qualified pseudonym', () => {
        expect(ownerIdOf(partyA)).toBe(`party:desk:${REF_A}`);
    });

    it('two parties of one channel are two owners', () => {
        expect(ownerIdOf(partyA)).not.toBe(ownerIdOf(partyB));
    });

    it('one pseudonym on two channels is two owners', () => {
        expect(ownerIdOf(partyA)).not.toBe(ownerIdOf({ ...partyA, channel_name: 'whatsapp' }));
    });

    it('the unqualified anonymous identifies nobody, in any case', () => {
        expect(ownerIdOf({ user_name: 'anonymous' })).toBeNull();
        expect(ownerIdOf({ user_name: 'Anonymous' })).toBeNull();
        expect(ownerIdOf({ user_name: 'anonymous', party_ref: null, channel_name: null })).toBeNull();
    });

    it('a half party identifies nobody — a pseudonym with no channel is forgeable by any channel', () => {
        expect(ownerIdOf({ user_name: 'anonymous', party_ref: REF_A })).toBeNull();
        expect(ownerIdOf({ user_name: 'anonymous', party_ref: REF_A, channel_name: '' })).toBeNull();
    });

    it('a channel with no pseudonym is not a party: a named actor stays itself', () => {
        expect(ownerIdOf({ user_name: 'alice', channel_name: 'desk' })).toBe('alice');
    });

    it('a non-canonical pair identifies nobody, so every id it yields is storable', () => {
        expect(ownerIdOf({ ...partyA, party_ref: 'aaa' })).toBeNull();
        expect(ownerIdOf({ ...partyA, channel_name: 'Desk' })).toBeNull();
        expect(ownerIdOf({ ...partyA, channel_name: 'de:sk' })).toBeNull();
    });

    it('a name in the party namespace is no principal — canonical or not', () => {
        expect(ownerIdOf({ user_name: `party:desk:${REF_A}` })).toBeNull();
        expect(ownerIdOf({ user_name: 'party:forged' })).toBeNull();
        // A STATED owner may still be a party: that is `parseOwnerId`'s question, not this one.
        expect(parseOwnerId(`party:desk:${REF_A}`)).toBe(`party:desk:${REF_A}`);
    });

    it('every party id it yields matches the stored pattern', () => {
        expect(PARTY_OWNER_ID_PATTERN.test(ownerIdOf(partyA) as string)).toBe(true);
        expect((ownerIdOf({ ...partyA, channel_name: 'c'.repeat(64) }) as string).length).toBe(135);
    });
});

describe('parseOwnerId — an owner stated as text', () => {
    it('refuses blank, anonymous and a non-canonical party value', () => {
        expect(parseOwnerId('')).toBeNull();
        expect(parseOwnerId('  ')).toBeNull();
        expect(parseOwnerId('ANONYMOUS')).toBeNull();
        expect(parseOwnerId('party:desk:xyz')).toBeNull();
        expect(parseOwnerId(`PARTY:desk:${REF_A}`)).toBeNull();
    });

    it('admits a user name and a canonical party owner', () => {
        expect(parseOwnerId('alice')).toBe('alice');
        expect(parseOwnerId(`party:desk:${REF_A}`)).toBe(`party:desk:${REF_A}`);
    });

    it('the namespace is compared without case', () => {
        expect(isPartyOwnerName('Party:x')).toBe(true);
        expect(isPartyOwnerName('partyer')).toBe(false);
    });
});

describe('isRecordOwner — in both directions', () => {
    const rowOfA = { owner_name: ownerIdOf(partyA) };

    it('party A owns the row it created', () => {
        expect(isRecordOwner(rowOfA, ownerIdOf(partyA))).toBe(true);
    });

    it('party B, same channel, another pseudonym, does not', () => {
        expect(isRecordOwner(rowOfA, ownerIdOf(partyB))).toBe(false);
    });

    it('the unqualified anonymous owns nothing — not even a row stored as anonymous', () => {
        expect(isRecordOwner(rowOfA, ownerIdOf({ user_name: 'anonymous' }))).toBe(false);
        expect(isRecordOwner({ owner_name: 'anonymous' }, ownerIdOf({ user_name: 'anonymous' }))).toBe(false);
    });

    it('a named principal owns its own row and no party row', () => {
        expect(isRecordOwner({ owner_name: 'alice' }, ownerIdOf({ user_name: 'alice' }))).toBe(true);
        expect(isRecordOwner(rowOfA, ownerIdOf({ user_name: 'alice' }))).toBe(false);
    });

    it('a non-string owner is owned by nobody', () => {
        expect(isRecordOwner({ owner_name: 42 }, '42' as OwnerId)).toBe(false);
    });
});

describe('ownerFilterOf — an identity that did not derive narrows to nothing', () => {
    it('owned_by for an identity, nobody for none', () => {
        expect(ownerFilterOf(partyA)).toEqual({ kind: 'owned_by', owner: `party:desk:${REF_A}` });
        expect(ownerFilterOf({ user_name: 'anonymous' })).toEqual({ kind: 'nobody' });
    });
});
