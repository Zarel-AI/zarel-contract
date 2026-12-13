// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Non-regression fixtures for the Batch-B jsonb capability modules (ADR-0125 US3 / SC-004).
 *
 * A frozen oracle pins each module's behavior to the pre-relocation concern packages:
 * record-validation TYPE_VALIDATORS (validate) + mcp-server ZOD_BUILDERS (zodSchema) +
 * contract CONSTRAINTS_BY_TYPE (constraintSchema). jsonb types have no scalar order (no
 * SqlComparable) and are not temporal.
 */
import type { FieldTypeModule, FieldView } from '../capabilities.js';
import type { FieldValidationError } from '../vocabulary.js';
import currency from './currency.js';
import address from './address.js';
import geolocation from './geolocation.js';
import referenceArray from './reference-array.js';

const view = (over: Partial<FieldView> = {}): FieldView => ({ name: 'f', ...over });
const err = (m: FieldTypeModule, value: unknown): FieldValidationError | null => m.Validatable.validate(view(), value);

describe('currency module', () => {
    it('validate — object { amount:number, currency_code:string }', () => {
        expect(err(currency, { amount: 10, currency_code: 'USD' })).toBeNull();
        expect(err(currency, 'x')?.expected).toBe('object { amount, currency_code }');
        expect(err(currency, [])?.constraint).toBe('type');
        expect(err(currency, { amount: '10', currency_code: 'USD' })?.expected).toBe('number (amount)');
        expect(err(currency, { amount: 10, currency_code: 1 })?.expected).toBe('string (currency_code)');
    });
    it('zodSchema — { amount, currency_code }', () => {
        const z = currency.ZodProducing.zodSchema();
        expect(z.safeParse({ amount: 1, currency_code: 'USD' }).success).toBe(true);
        expect(z.safeParse({ amount: '1', currency_code: 'USD' }).success).toBe(false);
    });
    it('no SqlComparable / TemporalArithmetic / Uniqueable', () => {
        expect(currency).not.toHaveProperty('SqlComparable');
        expect(currency).not.toHaveProperty('TemporalArithmetic');
        expect(currency).not.toHaveProperty('Uniqueable');
    });
});

describe('address module', () => {
    it('validate — required street/city/country, optional state/zip', () => {
        expect(err(address, { street: 's', city: 'c', country: 'US' })).toBeNull();
        expect(err(address, { street: 's', city: 'c', country: 'US', state: 'CA', zip: '90210' })).toBeNull();
        expect(err(address, { street: 's', city: 'c' })?.expected).toBe('string (country)');
        expect(err(address, { street: 's', city: 'c', country: 'US', state: 5 })?.expected).toBe('string (state)');
        expect(err(address, null)?.constraint).toBe('type');
    });
    it('zodSchema', () => {
        const z = address.ZodProducing.zodSchema();
        expect(z.safeParse({ street: 's', city: 'c', country: 'US' }).success).toBe(true);
        expect(z.safeParse({ street: 's', city: 'c' }).success).toBe(false);
    });
});

describe('geolocation module', () => {
    it('validate — numeric latitude + longitude', () => {
        expect(err(geolocation, { latitude: 1.2, longitude: 3.4 })).toBeNull();
        expect(err(geolocation, { latitude: '1', longitude: 2 })?.expected).toBe('number (latitude)');
        expect(err(geolocation, { latitude: 1, longitude: '2' })?.expected).toBe('number (longitude)');
        expect(err(geolocation, [1, 2])?.constraint).toBe('type');
    });
    it('zodSchema', () => {
        const z = geolocation.ZodProducing.zodSchema();
        expect(z.safeParse({ latitude: 1, longitude: 2 }).success).toBe(true);
        expect(z.safeParse({ latitude: '1', longitude: 2 }).success).toBe(false);
    });
});

describe('reference[] module', () => {
    it('validate — array of integer ids only', () => {
        expect(err(referenceArray, [1, 2, 3])).toBeNull();
        expect(err(referenceArray, [])).toBeNull();
        expect(err(referenceArray, [1, 2.5])?.expected).toBe('integer[]');
        expect(err(referenceArray, 5)?.constraint).toBe('type');
    });
    it('zodSchema — ids, id-only objects coerced, patch op accepted', () => {
        const z = referenceArray.ZodProducing.zodSchema(view());
        expect(z.safeParse([1, 2]).success).toBe(true);
        expect(z.safeParse([{ id: 2 }, { id: 4 }]).success).toBe(true); // id-only coercion
        expect(z.safeParse({ connect: [1] }).success).toBe(true);       // patch op
        expect(z.safeParse({}).success).toBe(false);                     // empty patch rejected
    });
    it('zodSchema — min_items / unique_items constraints layered', () => {
        const zMin = referenceArray.ZodProducing.zodSchema(view({ constraints: { min_items: 2 } }));
        expect(zMin.safeParse([1]).success).toBe(false);
        expect(zMin.safeParse([1, 2]).success).toBe(true);
        const zUniq = referenceArray.ZodProducing.zodSchema(view({ constraints: { unique_items: true } }));
        expect(zUniq.safeParse([1, 1]).success).toBe(false);
        expect(zUniq.safeParse([1, 2]).success).toBe(true);
    });
});
