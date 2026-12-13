// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import currency from './currency.js';
import { addAmounts, divideAmount, scaleAmount, subtractAmounts } from './currency-arithmetic.js';

describe('currency arithmetic is exact', () => {
    it('10.1 + 20.2 is 30.3, not 30.299999999999997', () => {
        expect(10.1 + 20.2).not.toBe(30.3);
        expect(addAmounts(10.1, 20.2)).toBe(30.3);
    });

    it('subtracts exactly and keeps more than four digits it was given (no rounding for ±)', () => {
        expect(subtractAmounts(0.3, 0.1)).toBe(0.2);
        expect(addAmounts(1.23456, 0.00001)).toBe(1.23457);
        expect(addAmounts(1e-7, 2e-7)).toBe(3e-7);
        expect(subtractAmounts(1, 2.5)).toBe(-1.5);
    });

    it('scales by a number, rounding half-even to the fourth digit', () => {
        expect(scaleAmount(9.99, 1.075)).toBe(10.7392); // 10.73925 is a tie → even
        expect(scaleAmount(0.5, 0.0001)).toBe(0); // 0.00005 tie → 0
    });

    it('a tie rounds to even, both ways', () => {
        expect(scaleAmount(0.00005, 1)).toBe(0); // 0.00005 → 0.0000 (0 is even)
        expect(scaleAmount(0.00015, 1)).toBe(0.0002); // 1.5 → 2
        expect(scaleAmount(0.00025, 1)).toBe(0.0002); // 2.5 → 2
        expect(scaleAmount(-0.00025, 1)).toBe(-0.0002);
        expect(scaleAmount(10, 0.33333)).toBe(3.3333);
    });

    it('divides by a number to the fourth digit, half-even', () => {
        expect(divideAmount(10, 3)).toBe(3.3333);
        expect(divideAmount(20, 3)).toBe(6.6667);
        expect(divideAmount(1, 8)).toBe(0.125);
        expect(divideAmount(0.0001, 2)).toBe(0); // 0.00005 tie → 0
        expect(divideAmount(0.0003, 2)).toBe(0.0002); // 0.00015 tie → 0.0002
        expect(divideAmount(-10, 3)).toBe(-3.3333);
        expect(divideAmount(10, -4)).toBe(-2.5);
    });

    it('the module builds coded values with the unit of its operand', () => {
        const a = { amount: 10.1, currency_code: 'BRL' };
        const b = { amount: 20.2, currency_code: 'BRL' };
        const h = currency.CodedMagnitude;
        expect(h.add(a, b)).toEqual({ amount: 30.3, currency_code: 'BRL' });
        expect(h.subtract(b, a)).toEqual({ amount: 10.1, currency_code: 'BRL' });
        expect(h.scale(a, 2)).toEqual({ amount: 20.2, currency_code: 'BRL' });
        expect(h.divide(b, 2)).toEqual({ amount: 10.1, currency_code: 'BRL' });
    });
});

describe('a currency declaration refuses a config key nothing reads', () => {
    it('accepts default_currency alone', () => {
        expect(currency.DeclarationValidatable.validateDeclaration({ config: { default_currency: 'USD' } })).toBeNull();
    });
    it('refuses precision', () => {
        expect(currency.DeclarationValidatable.validateDeclaration({ config: { default_currency: 'USD', precision: 2 } }))
            .toMatch(/unknown config: precision/);
    });
});
