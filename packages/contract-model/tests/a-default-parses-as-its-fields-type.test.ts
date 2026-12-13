// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A field's `default` is judged as a value of the field's type when the contract is validated, so
 * `default: "cincuenta"` on a `currency` field is refused where it is authored and not first when a record is born.
 */
import { ContractParser } from '../src/parser/contract-parser.js';

const parse = (field: string): string[] => {
    try {
        ContractParser.parse(`entities:\n  - name: item\n    fields:\n      - name: f\n${field}`);
        return [];
    } catch (e) {
        return [(e as { errors?: string[] }).errors?.join('\n') ?? (e as Error).message];
    }
};

describe('a default parses as its field type', () => {
    it('refuses text on a currency field, and a code that is not ISO 4217', () => {
        expect(parse('        type: currency\n        config: { default_currency: USD }\n        default: cincuenta\n').join()).toMatch(/default does not match type|default names code/);
        expect(parse('        type: currency\n        config: { default_currency: USD }\n        default: { amount: 5, currency_code: usd }\n').join()).toMatch(/default does not match type|default names code/);
    });

    it('reads a derived vocabulary as the field\'s options, and never runs a tenant pattern', () => {
        expect(parse('        type: string\n        constraints: { pattern: "^(a+)+$" }\n        default: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa!\n')).toEqual([]);
        expect(parse('        type: enum\n        options: [a, b]\n        default: c\n').join()).toMatch(/default does not match type enum/);
    });

    it('judges a default over a vocabulary the contract derives', () => {
        expect(parse('        type: enum[]\n        options_from: item.fields\n        default: []\n')).toEqual([]);
    });

    it('refuses text on a number and a boolean', () => {
        expect(parse('        type: number\n        default: abc\n').join()).toMatch(/default does not match type|default names code/);
        expect(parse('        type: boolean\n        default: maybe\n').join()).toMatch(/default does not match type|default names code/);
    });

    it('accepts a default of the field\'s type', () => {
        expect(parse('        type: currency\n        config: { default_currency: USD }\n        default: { amount: 5, currency_code: USD }\n')).toEqual([]);
        expect(parse('        type: number\n        default: 3\n')).toEqual([]);
        expect(parse('        type: enum\n        options: [a, b]\n        default: a\n')).toEqual([]);
    });

    it('accepts the text a catalog keeps a number or a boolean default as, an export\'s own spelling', () => {
        expect(parse('        type: number\n        default: "0.3"\n')).toEqual([]);
        expect(parse('        type: boolean\n        default: "false"\n')).toEqual([]);
        expect(parse('        type: number\n        default: "abc"\n').join()).toMatch(/default does not match type number/);
    });
});
