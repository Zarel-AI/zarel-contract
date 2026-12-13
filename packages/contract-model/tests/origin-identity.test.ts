// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Who a request's originator is: the stored origin, a flow run's origin, and comparing two.
 */
import { originIdentityOf, runOriginOf, samePrincipal } from '../src/domain/types/permission';

describe('originIdentityOf — read defensively off stored JSON', () => {
    it('reads a user, and a user with a whole party pair', () => {
        expect(originIdentityOf({ user_name: 'maria' })).toEqual({ user_name: 'maria' });
        expect(originIdentityOf({ user_name: 'anonymous', party_ref: 'p', channel_name: 'whatsapp' }))
            .toEqual({ user_name: 'anonymous', party_ref: 'p', channel_name: 'whatsapp' });
    });

    it('drops half a party pair rather than trusting it', () => {
        expect(originIdentityOf({ user_name: 'anonymous', party_ref: 'p' })).toEqual({ user_name: 'anonymous' });
    });

    it('answers nothing for what is not an origin', () => {
        for (const v of [null, undefined, 'maria', {}, { user_name: '' }, { user_name: 7 }]) {
            expect(originIdentityOf(v)).toBeUndefined();
        }
    });
});

describe('runOriginOf — who a flow run is on behalf of', () => {
    it('is the origin its start recorded, when there is one', () => {
        expect(runOriginOf({ actor: 'system@zarel.ai', trigger_data: { __origin: { user_name: 'maria' } } }))
            .toEqual({ user_name: 'maria' });
    });

    it('is its own actor otherwise, with the party pair the run owns', () => {
        expect(runOriginOf({ actor: 'jose', trigger_data: {} })).toEqual({ user_name: 'jose' });
        expect(runOriginOf({ actor: 'anonymous', party_ref: 'p', channel_name: 'desk' }))
            .toEqual({ user_name: 'anonymous', party_ref: 'p', channel_name: 'desk' });
        expect(runOriginOf({ actor: 'anonymous', party_ref: 'p', channel_name: null })).toEqual({ user_name: 'anonymous' });
    });
});

describe('samePrincipal', () => {
    it('compares users by name and parties by their whole pair, and never a user to a party', () => {
        expect(samePrincipal({ kind: 'user', user_name: 'a' }, { kind: 'user', user_name: 'a' })).toBe(true);
        expect(samePrincipal({ kind: 'user', user_name: 'a' }, { kind: 'user', user_name: 'b' })).toBe(false);
        const party = { kind: 'party', party_ref: 'p', channel_name: 'desk' } as const;
        expect(samePrincipal(party, { ...party })).toBe(true);
        expect(samePrincipal(party, { ...party, channel_name: 'whatsapp' })).toBe(false);
        expect(samePrincipal(party, { ...party, party_ref: 'q' })).toBe(false);
        expect(samePrincipal({ kind: 'user', user_name: 'p' }, party)).toBe(false);
    });
});
