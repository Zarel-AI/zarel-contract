// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0112 — the "who" vocabulary is TWO orthogonal pseudo-roles: `public`
 * (anyone, incl. the anonymous session → read/use) and `owner` (your own rows →
 * incl. `owner:create` = create-your-own = registration). The misnamed `self`
 * pseudo-role is RETIRED.
 *
 * Gates QI-002 (public/owner are the pseudo-roles; no `self`) and QI-006
 * (pseudo-roles are never serialized as declared/assignable tenant roles).
 */

import { describe, it, expect } from '@jest/globals';
import {
    PSEUDO_ROLE_NAMES,
    isPseudoRole,
    ROLE_NAME_PATTERN,
} from '../../src/parser/index.js';
import { AuthorizationSchema } from '../../src/parser/authorization-schemas.js';
import { extractRolesFromPolicies } from '../../src/serializer-roles.js';

describe('ADR-0112 reserved-role vocabulary (public + owner; self retired)', () => {
    it('`public` and `owner` are the pseudo-roles; `self` is gone', () => {
        expect(PSEUDO_ROLE_NAMES).toEqual(expect.arrayContaining(['public', 'owner']));
        expect(PSEUDO_ROLE_NAMES).not.toContain('self');
        expect(isPseudoRole('public')).toBe(true);
        expect(isPseudoRole('owner')).toBe(true);
        expect(isPseudoRole('self')).toBe(false);
    });

    it('`system` is an ordinary tenant role, not reserved nor a pseudo-role', () => {
        expect(PSEUDO_ROLE_NAMES).not.toContain('system');
        expect(isPseudoRole('system')).toBe(false);
        // accepted by the pattern only because it is a plain snake_case slug
        expect(ROLE_NAME_PATTERN.test('system')).toBe(true);
    });

    it('the role-name pattern accepts `public`, `owner`, slugs', () => {
        for (const name of ['public', 'owner', 'system', 'restaurant_manager']) {
            expect(ROLE_NAME_PATTERN.test(name)).toBe(true);
        }
    });

    it('the authorization schema accepts `public` and `owner` (incl. `owner:create`)', () => {
        // ADR-0136: the role-centric authz schema accepts `public`/`owner` as role
        // VALUES on operational on-paths (incl. `owner:create` = registration).
        expect(
            AuthorizationSchema.safeParse([
                { role: 'public', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }] }] },
                { role: 'owner', grants: [{ on: 'records/orders', actions: [{ create: { fields: { kind: 'all' } } }] }] },
            ]).success,
        ).toBe(true);
    });
});

describe('ADR-0112 pseudo-roles are never serialized as declared roles (QI-006)', () => {
    it('extractRolesFromPolicies skips public/owner, keeps real roles', () => {
        const roles = extractRolesFromPolicies([
            { role: 'public', action: 'read' },
            { role: 'owner', action: 'create' },
            { role: 'restaurant_manager', action: 'create' },
        ] as never);
        const names = roles.map((r) => r.name);
        expect(names).toEqual(['restaurant_manager']);
        expect(names).not.toContain('public');
        expect(names).not.toContain('owner');
    });
});
