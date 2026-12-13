// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `ownValue` — `bag[key]` with the prototype chain cut off.
 *
 * Every reader of a bag keyed by a name somebody else chose reads through it: an expression's
 * field, a `{{record.<field>}}` template, a query parameter.
 */

import { ownValue } from '../src/has-key';

describe('ownValue', () => {
    it('reads what the bag owns, including a falsy value and an own `undefined`', () => {
        expect(ownValue({ status: 'open' }, 'status')).toBe('open');
        expect(ownValue({ count: 0 }, 'count')).toBe(0);
        expect(ownValue({ gone: null }, 'gone')).toBeNull();
        expect(ownValue({ unset: undefined }, 'unset')).toBeUndefined();
    });

    it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
        'answers undefined for `%s` on a bag that does not own it, where `bag[key]` reads Object.prototype',
        (name) => {
            const bag: Record<string, unknown> = { status: 'open' };
            expect(bag[name]).toBeDefined();
            expect(ownValue(bag, name)).toBeUndefined();
        },
    );

    it('reads a field the bag OWNS under an Object.prototype name — a guard, not a deny-list', () => {
        const bag = JSON.parse('{"constructor":"acme","__proto__":"own"}') as Record<string, unknown>;
        expect(ownValue(bag, 'constructor')).toBe('acme');
        expect(ownValue(bag, '__proto__')).toBe('own');
        expect(ownValue({ toString: 'shown' }, 'toString')).toBe('shown');
    });

    it('reads a null-prototype bag', () => {
        const bag = Object.assign(Object.create(null) as Record<string, unknown>, { status: 'open' });
        expect(ownValue(bag, 'status')).toBe('open');
        expect(ownValue(bag, 'constructor')).toBeUndefined();
    });
});
