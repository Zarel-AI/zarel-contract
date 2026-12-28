// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Spec-018 §FR-G — UserContext type drop (T042 / T041 follow-up).
 *
 * The canonical `UserContext` interface in
 * `runtime/packages/contract-model/src/domain/types/permission.ts` deliberately
 * does NOT carry `roles: string[]`. Caller-supplied roles are an
 * ADR-0001 §3 violation (see spec-018 Q5 expansion); roles are
 * DB-authoritative only and must be fetched server-side via
 * `permissionService.isSuperUser` / `permissionService.getUserRoles`.
 *
 * This test locks the type-system invariant: any future attempt to add
 * `roles` back to the canonical UserContext shape will fail to compile,
 * which fails this test at jest's pre-emit pass.
 */
import type { UserContext } from '../src/domain/types/permission.js';

describe('UserContext shape (FR-G — no roles field)', () => {
    it('rejects a literal that includes a roles property', () => {
        // The cast triggers TS2353 ("Object literal may only specify known
        // properties, and 'roles' does not exist in type 'UserContext'") at
        // compile time. The // @ts-expect-error directive both proves the
        // error fires AND makes the directive itself a compile error if the
        // type ever gains `roles` back. Either way, the regression cannot
        // land silently.
        const offending: UserContext = {
            tenant_name: 't',
            user_name: 'a',
            // @ts-expect-error — UserContext intentionally has no `roles` field
            roles: ['admin'],
        };
        // Use the value to satisfy noUnusedLocals.
        expect(offending.user_name).toBe('a');
    });

    it('accepts a literal with only the canonical fields', () => {
        const valid: UserContext = {
            tenant_name: 't',
            user_name: 'a',
        };
        expect(valid.tenant_name).toBe('t');
        expect(valid.user_name).toBe('a');
    });

    it('accepts the optional source_ref / user_agent provenance fields', () => {
        const withTelemetry: UserContext = {
            tenant_name: 't',
            user_name: 'a',
            source_ref: 'a'.repeat(64),
            user_agent: 'jest',
        };
        expect(withTelemetry.source_ref).toBe('a'.repeat(64));
        expect(withTelemetry.user_agent).toBe('jest');
    });
});
