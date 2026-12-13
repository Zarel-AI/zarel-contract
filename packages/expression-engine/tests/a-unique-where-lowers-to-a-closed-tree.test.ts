// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A field's `unique: { where }` lowers at publish to a closed predicate tree, which a
 * trigger evaluates without running the expression engine. What it cannot say is refused naming the
 * construct, and a clean `where` publishes and is the control.
 */
import { ValidationError } from '@zarel-ai/core';
import { judgeContractExpressions, type ValidatableEntity } from '../src/expression-validator';
import { lowerUniqueWhere, uniqueClaimOf } from '../src/unique-where';

const bookings: ValidatableEntity = {
    name: 'bookings',
    fields: [
        { name: 'slot', type: 'string' },
        { name: 'state', type: 'enum' },
        { name: 'seats', type: 'number' },
        { name: 'paid', type: 'boolean' },
        { name: 'starts_at', type: 'datetime' },
        { name: 'sealed', type: 'string', personal: true },
        { name: 'shown', type: 'string', compute: { expression: 'slot', strategy: 'read' } },
    ],
};

describe('lowerUniqueWhere', () => {
    it('lowers and / or / not over a field compared with a literal, either way round', () => {
        expect(lowerUniqueWhere('state != "cancelled" and "refunded" != state', bookings)).toEqual({
            kind: 'lowered',
            claim: { op: 'and', args: [{ op: 'ne', field: 'state', value: 'cancelled' }, { op: 'ne', field: 'state', value: 'refunded' }] },
        });
        expect(lowerUniqueWhere('not (paid == false) or seats == 2 or slot == null', bookings)).toMatchObject({ kind: 'lowered' });
    });

    it.each([
        ['a call', 'upper(state) == "A"', /the call 'upper\(\)'/],
        ['the clock', 'now() == null', /the call 'now\(\)'/],
        ['a navigation', 'state.x == "a"', /a navigation/],
        ['an order comparison', 'seats > 1', /the operator '>'/],
        ['arithmetic', 'seats + 1 == 2', /the operator '\+'/],
        ['a field against a field', 'state == slot', /must compare with a literal/],
        ['a bare field', 'paid', /the bare field 'paid'/],
        ['a conditional', 'paid ? true : false', /a conditional/],
        ['a personal field', 'sealed == "x"', /personal/],
        ['a field computed on read', 'shown == "x"', /computed when a record is read/],
        ['a datetime field', 'starts_at == null', /a 'datetime' field/],
        ['a literal of the wrong type', 'seats == "two"', /compared with a string/],
        ['a number that is not finite', 'seats == 1e999', /not finite/],
        ['an unknown field', 'nope == 1', /'nope' is not a field of 'bookings'/],
    ])('refuses %s, naming it', (_why, where, why) => {
        const lowered = lowerUniqueWhere(where, bookings);
        expect(lowered.kind).toBe('refused');
        expect(lowered).toMatchObject({ why: expect.stringMatching(why) });
    });

    it('refuses a claim longer than the bound, and reports a where that does not parse', () => {
        const long = Array.from({ length: 20 }, (_, i) => `seats == ${i}`).join(' or ');
        expect(lowerUniqueWhere(long, bookings)).toMatchObject({ kind: 'refused', why: expect.stringMatching(/longer than 32 nodes/) });
        expect(lowerUniqueWhere('state ==', bookings).kind).toBe('unparsed');
    });
});

describe('a unique where at publish', () => {
    const judge = (where: string): readonly string[] => judgeContractExpressions({
        entities: [{ ...bookings, fields: bookings.fields.map((f) => (f.name === 'slot' ? { ...f, constraints: { unique: true, unique_where: where } } : f)) }],
    } as never, [bookings], {}).errors;

    it('publishes a clean where, and refuses an unevaluable one once, naming the field', () => {
        expect(judge('state != "cancelled"')).toEqual([]);
        const errors = judge('seats > 1');
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/^Field 'slot' unique where on 'bookings': it cannot be evaluated where a record is written — the operator '>'/);
        // A where the site table refuses is refused there, once.
        expect(judge('nope == 1')).toHaveLength(1);
    });

    it('refuses a where on `users`, whose claims are keyed digests', () => {
        const users: ValidatableEntity = { name: 'users', fields: [{ name: 'email', type: 'string' }, { name: 'state', type: 'string' }] };
        const errors = judgeContractExpressions({
            entities: [{ ...users, fields: [{ name: 'email', type: 'string', constraints: { unique: true, unique_where: 'state != "x"' } }, users.fields[1]] }],
        } as never, [users], {}).errors;
        expect(errors).toEqual([expect.stringMatching(/^Field 'email' unique where on 'users': .*declare `unique: true`/)]);
    });
});

describe('uniqueClaimOf — the claim a field door stores', () => {
    it('is the lowered tree for a where, and null for an unconditional unique or none', () => {
        expect(uniqueClaimOf({ unique: true, unique_where: 'state != "cancelled"' })).toEqual({ op: 'ne', field: 'state', value: 'cancelled' });
        expect([uniqueClaimOf({ unique: true }), uniqueClaimOf({}), uniqueClaimOf(null)]).toEqual([null, null, null]);
    });

    it('refuses a where no trigger can evaluate with a ValidationError naming the construct, never a bare Error', () => {
        expect(() => uniqueClaimOf({ unique: true, unique_where: 'seats > 1' })).toThrow(ValidationError);
        expect(() => uniqueClaimOf({ unique: true, unique_where: 'state ==' })).toThrow(ValidationError);
    });
});
