// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A role the platform's role predicate counts by derivation (`platform_source_reader`, the
 * source principal's read) is never a tenant's to declare: a tenant that declared it would hand its
 * full contract and record read to every person holding it.
 */

import { BUILT_IN_ROLE_NAMES } from '../src/parser/reserved-roles';
import { RoleSchema } from '../src/parser/entity-schemas';

describe('a tenant declares no built-in role', () => {
    it.each(BUILT_IN_ROLE_NAMES)('refuses `%s` as a role definition', (name) => {
        const parsed = RoleSchema.safeParse({ name, auto_assign: true });
        expect(parsed.success).toBe(false);
        expect(JSON.stringify(parsed.error?.issues)).toContain('reserved');
    });

    it('still accepts an ordinary role', () => {
        expect(RoleSchema.safeParse({ name: 'supervisor' }).success).toBe(true);
    });
});
