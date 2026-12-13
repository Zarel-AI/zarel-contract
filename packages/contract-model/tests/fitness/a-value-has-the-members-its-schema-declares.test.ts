// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A member chain continues only through a value that has members, and what has members is the
 * vocabulary's to say, read off each type's own schema so no list of types stands beside it.
 */

import { all, memberTypeOf, membersOf } from '../../src/field-types/index';

describe('a value has the members its schema declares', () => {
    it('only an object has any', () => {
        expect(all().filter(m => membersOf(m.meta.name).length > 0).map(m => m.meta.name).sort()).toEqual(['address', 'currency', 'geolocation']);
    });

    it.each([
        ['address', ['street', 'city', 'state', 'zip', 'country']],
        ['currency', ['amount', 'currency_code']],
        ['geolocation', ['latitude', 'longitude']],
    ])('%s has its own', (name, members) => {
        expect(membersOf(name)).toEqual(members);
    });

    it.each([
        ['address', 'city', 'string'],
        ['address', 'zip', 'string'],
        ['currency', 'amount', 'number'],
        ['currency', 'currency_code', 'string'],
        ['geolocation', 'latitude', 'number'],
    ])('%s.%s holds a %s', (name, member, held) => {
        expect(memberTypeOf(name, member)).toBe(held);
    });

    it('a name the vocabulary does not hold has none', () => {
        expect(membersOf('no-such-type')).toEqual([]);
        expect(memberTypeOf('no-such-type', 'x')).toBeUndefined();
        expect(memberTypeOf('address', 'x')).toBeUndefined();
        expect(memberTypeOf('address', 'constructor')).toBeUndefined();
    });
});
