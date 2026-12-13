// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Non-regression fixtures for the Batch-C scalar capability modules (ADR-0125 US3 / SC-004) +
 * the DeclarationValidatable rules (enum, currency). A frozen oracle pins each module's behavior to
 * the pre-relocation concern packages (record-validation TYPE_VALIDATORS, mcp-server ZOD_BUILDERS,
 * contract CONSTRAINTS_BY_TYPE + field-service declaration checks).
 */
import type { FieldTypeModule, FieldView } from '../capabilities.js';
import type { FieldValidationError } from '../vocabulary.js';
import stringType from './string.js';
import numberType from './number.js';
import booleanType from './boolean.js';
import enumType from './enum.js';
import reference from './reference.js';
import markdown from './markdown.js';
import currency from './currency.js';

const view = (over: Partial<FieldView> = {}): FieldView => ({ name: 'f', ...over });
const err = (m: FieldTypeModule, value: unknown): FieldValidationError | null => m.Validatable.validate(view(), value);

describe('string / markdown modules', () => {
    it('validate — string only', () => {
        expect(err(stringType, 'x')).toBeNull();
        expect(err(stringType, 123)?.expected).toBe('string');
        expect(err(markdown, 'x')).toBeNull();
        expect(err(markdown, 123)?.expected).toBe('string');
    });
    it('zodSchema — plain string + format/length/pattern constraints layered', () => {
        expect(stringType.ZodProducing.zodSchema(view()).safeParse('anything').success).toBe(true);
        const email = stringType.ZodProducing.zodSchema(view({ constraints: { format: 'email' } }));
        expect(email.safeParse('a@b.com').success).toBe(true);
        expect(email.safeParse('nope').success).toBe(false);
        const bounded = stringType.ZodProducing.zodSchema(view({ constraints: { min_length: 2, max_length: 4 } }));
        expect(bounded.safeParse('a').success).toBe(false);
        expect(bounded.safeParse('abc').success).toBe(true);
        // markdown shares the string builder
        expect(markdown.ZodProducing.zodSchema(view()).safeParse('# hi').success).toBe(true);
    });
});

describe('number module', () => {
    it('validate — number only', () => {
        expect(err(numberType, 5)).toBeNull();
        expect(err(numberType, '5')?.expected).toBe('number');
    });
    it('zodSchema — numeric bounds', () => {
        const z = numberType.ZodProducing.zodSchema(view({ constraints: { minimum: 0, exclusive_maximum: 10 } }));
        expect(z.safeParse(0).success).toBe(true);
        expect(z.safeParse(-1).success).toBe(false);
        expect(z.safeParse(10).success).toBe(false);
    });
});

describe('boolean module', () => {
    it('validate — boolean only', () => {
        expect(err(booleanType, true)).toBeNull();
        expect(err(booleanType, 'true')?.expected).toBe('boolean');
    });
    it('zodSchema', () => {
        expect(booleanType.ZodProducing.zodSchema().safeParse(true).success).toBe(true);
        expect(booleanType.ZodProducing.zodSchema().safeParse('x').success).toBe(false);
    });
});

describe('enum module', () => {
    const opts = view({ options: ['open', 'closed'] });
    it('validate — string ∈ options (custom enum error)', () => {
        expect(enumType.Validatable.validate(opts, 'open')).toBeNull();
        const bad = enumType.Validatable.validate(opts, 'other');
        expect(bad?.constraint).toBe('enum');
        expect(bad?.message).toBe('Field \'f\' must be one of: open, closed');
        expect(enumType.Validatable.validate(opts, 5)?.expected).toBe('string (enum)');
    });
    it('zodSchema — z.enum(options) / z.string() when unset', () => {
        const z = enumType.ZodProducing.zodSchema(opts);
        expect(z.safeParse('open').success).toBe(true);
        expect(z.safeParse('other').success).toBe(false);
        expect(enumType.ZodProducing.zodSchema(view()).safeParse('anything').success).toBe(true);
    });
    it('DeclarationValidatable — options required', () => {
        expect(enumType.DeclarationValidatable.validateDeclaration({ options: ['a'] })).toBeNull();
        expect(enumType.DeclarationValidatable.validateDeclaration({ options: [] })).toBe('Enum fields must have options');
        expect(enumType.DeclarationValidatable.validateDeclaration({})).toBe('Enum fields must have options');
    });
});

describe('reference module', () => {
    it('validate — integer id only (value behavior; NG-005 relationship excluded)', () => {
        expect(err(reference, 5)).toBeNull();
        expect(err(reference, 5.5)?.expected).toBe('integer');
        expect(err(reference, 'x')?.expected).toBe('integer');
    });
    it('zodSchema — integer id or inline object', () => {
        const z = reference.ZodProducing.zodSchema();
        expect(z.safeParse(5).success).toBe(true);
        expect(z.safeParse({ name: 'x' }).success).toBe(true);
        expect(z.safeParse('x').success).toBe(false);
    });
});

describe('currency DeclarationValidatable', () => {
    it('requires a non-empty config.default_currency (falsy check — rejects empty string / 0)', () => {
        expect(currency.DeclarationValidatable.validateDeclaration({ config: { default_currency: 'USD' } })).toBeNull();
        expect(currency.DeclarationValidatable.validateDeclaration({ config: {} })).toBe('Currency fields must specify config.default_currency');
        expect(currency.DeclarationValidatable.validateDeclaration({})).toBe('Currency fields must specify config.default_currency');
        // Preserves field-service's prior strictness: an empty/zero code is not a valid ISO code.
        expect(currency.DeclarationValidatable.validateDeclaration({ config: { default_currency: '' } })).toBe('Currency fields must specify config.default_currency');
        expect(currency.DeclarationValidatable.validateDeclaration({ config: { default_currency: 0 } })).toBe('Currency fields must specify config.default_currency');
    });
});
