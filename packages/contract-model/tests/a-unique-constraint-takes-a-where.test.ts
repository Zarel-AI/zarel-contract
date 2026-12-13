// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `constraints.unique` is `true`, or `{ where }`: the records that `where` keeps hold their
 * value uniquely, and the rest hold nothing. Top level only, as `true` is; and read through one
 * definition, so no consumer tests `=== true`.
 */
import { StringConstraintsSchema } from '../src/field-types/constraint-schemas';
import { claimsUnique, uniqueWhereOf } from '../src/field-types/unique-declaration';

describe('constraints.unique', () => {
    it.each([{ unique: true }, { unique: false }, { unique: true, unique_where: 'state != "cancelled"' }])('admits %j at the top level', (constraints) => {
        expect(StringConstraintsSchema.safeParse(constraints).success).toBe(true);
    });

    it.each([
        ['an empty where', { unique: true, unique_where: '' }],
        ['a unique_where with no unique beside it', { unique_where: 'a == 1' }],
        ['a unique that is not a boolean', { unique: { where: 'a == 1' } }],
        ['a number', { unique: 1 }],
        ['a nested declaration', { all_of: [{ unique: true, unique_where: 'a == 1' }] }],
    ])('refuses %s', (_why, constraints) => {
        expect(StringConstraintsSchema.safeParse(constraints).success).toBe(false);
    });
});

describe('claimsUnique and uniqueWhereOf', () => {
    it('read every spelling of the declaration alike', () => {
        expect([claimsUnique({ unique: true }), uniqueWhereOf({ unique: true })]).toEqual([true, undefined]);
        expect([claimsUnique({ unique: true, unique_where: 'a == 1' }), uniqueWhereOf({ unique: true, unique_where: 'a == 1' })]).toEqual([true, 'a == 1']);
        for (const none of [{ unique: false }, {}, undefined, null, 'x']) {
            expect([claimsUnique(none), uniqueWhereOf(none)]).toEqual([false, undefined]);
        }
    });
});
