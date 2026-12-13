// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The addressing scheme four session stores depend on for tenant isolation.
 *
 * These stores keep process-global maps, and `session_key` is client-chosen and
 * unique only within a tenant, so the ONLY thing keeping one tenant's session out
 * of another's slot is that this function never produces the same string for two
 * different identities. Nothing else in the system checks it — the stores treat
 * the key it returns as authoritative.
 */

import { sessionIdentity, parseSessionIdentity } from '../src/domain/session-identity';

describe('sessionIdentity', () => {
    it('round-trips every identity it produces', () => {
        const cases: Array<[string, string]> = [
            ['acme', 'default'],
            ['acme', 'acme:alice:conversation'],
            ['acme', ''],
            ['a', 'b'],
        ];

        for (const [tenant_name, session_key] of cases) {
            expect(parseSessionIdentity(sessionIdentity(tenant_name, session_key)))
                .toEqual({ tenant_name, session_key });
        }
    });

    it('never collides across identities that differ in where the split falls', () => {
        // The failure a printable separator would have: with `:`, the identities
        // ('a', 'b:c') and ('a:b', 'c') are the same string, and `session_key` is a
        // free-form client value — so one tenant could mint a key that resolves
        // into another tenant's slot.
        expect(sessionIdentity('a', 'b:c')).not.toBe(sessionIdentity('a:b', 'c'));
        expect(sessionIdentity('acme', 'x')).not.toBe(sessionIdentity('acmex', ''));
        expect(sessionIdentity('acme', '')).not.toBe(sessionIdentity('', 'acme'));
    });

    it('a session_key cannot carry the separator, so it cannot forge an identity', () => {
        // NUL is unrepresentable in a PostgreSQL `text` value, so no client key can
        // contain one. Even if one did, the FIRST separator wins, so the tenant is
        // whatever the caller proved — a forged key lands in the caller's own slot.
        const forged = sessionIdentity('attacker', `victim${'\u0000'}default`);
        expect(parseSessionIdentity(forged).tenant_name).toBe('attacker');
    });

    it('distinguishes two tenants that mint the same client key', () => {
        // The defect the identity exists to prevent.
        expect(sessionIdentity('acme', 'default')).not.toBe(sessionIdentity('globex', 'default'));
    });

    it('refuses to parse anything it did not produce', () => {
        // The likely mistake is a bare `session_key`. Slicing on `indexOf`'s -1
        // would answer with a tenant one character short of the whole string:
        // plausible-looking, wrong, and silent.
        expect(() => parseSessionIdentity('acme:alice:api')).toThrow(/not a session identity/);
        expect(() => parseSessionIdentity('')).toThrow(/not a session identity/);
    });
});
