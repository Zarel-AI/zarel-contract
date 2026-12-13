// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A `currency` field's `currency_codes` is enforced at every write: a value in another code is
 * refused, naming the constraint, so a publish that judges a payment block against the codes is true.
 */
import { validateFieldConstraints, type ConstrainedField } from '../src/field-types';
import { FieldSchema } from '../src/parser/entity-schemas.js';

const field = (constraints: Record<string, unknown>): ConstrainedField =>
    ({ name: 'price', fieldType: 'currency', constraints });
const money = (code: string): unknown => ({ amount: 5, currency_code: code });

describe('currency_codes', () => {
    it('refuses a value whose code the field does not list', () => {
        const errors = validateFieldConstraints(field({ currency_codes: ['USD', 'EUR'] }), money('BRL'));
        expect(errors.map((e) => e.constraint)).toEqual(['currency_codes']);
    });

    it('accepts a listed code, and a field that lists none holds any', () => {
        expect(validateFieldConstraints(field({ currency_codes: ['USD', 'EUR'] }), money('EUR'))).toEqual([]);
        expect(validateFieldConstraints(field({}), money('BRL'))).toEqual([]);
    });

    it('is admitted on a currency field only, at the top level only, and as ISO codes', () => {
        const parse = (type: string, constraints: unknown): boolean => FieldSchema.safeParse({
            name: 'f', type, config: type === 'currency' ? { default_currency: 'USD' } : undefined, constraints,
        }).success;
        expect(parse('currency', { currency_codes: ['USD'] })).toBe(true);
        expect(parse('number', { currency_codes: ['USD'] })).toBe(false);
        expect(parse('currency', { currency_codes: ['usd'] })).toBe(false);
        expect(parse('currency', { currency_codes: ['USD', 'USD'] })).toBe(false);
        expect(parse('currency', { not: { currency_codes: ['USD'] } })).toBe(false);
    });

    it('refuses a default_currency outside the field\'s own codes: the forms fill the code from it', () => {
        const declared = (defaultCurrency: string): boolean => FieldSchema.safeParse({
            name: 'f', type: 'currency', config: { default_currency: defaultCurrency }, constraints: { currency_codes: ['EUR'] },
        }).success;
        expect(declared('EUR')).toBe(true);
        expect(declared('ARS')).toBe(false);
    });
});
