// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { EntitySchema } from '../src/parser/entity-schemas';
import { STRING_FORMATS } from '../src/field-types/string-formats';

const field = (name: string, format?: string): Record<string, unknown> => ({ name, type: 'string', ...(format !== undefined ? { constraints: { format } } : {}) });

describe('`format: locale` marks a field as the language of the person the record is', () => {
    it('accepts a locale code and refuses anything else', () => {
        expect(STRING_FORMATS.locale.test('es')).toBe(true);
        expect(STRING_FORMATS.locale.test('en')).toBe(true);
        expect(STRING_FORMATS.locale.test('Spanish')).toBe(false);
        expect(STRING_FORMATS.locale.test('es_AR')).toBe(false);
        expect(STRING_FORMATS.locale.test('español')).toBe(false);
        expect(STRING_FORMATS.locale.test('e')).toBe(false);
        expect(STRING_FORMATS.locale.test('')).toBe(false);
    });

    it('accepts a language tag with a region, whatever its case: es-AR, pt-BR, en-US, es-419', () => {
        for (const v of ['es-AR', 'pt-BR', 'en-US', 'es-419', 'ES-ar']) expect(STRING_FORMATS.locale.test(v)).toBe(true);
        for (const v of ['es-', 'es-A', 'es-ARG', 'es-41', 'es-AR-x']) expect(STRING_FORMATS.locale.test(v)).toBe(false);
        expect(STRING_FORMATS.locale.expected).toBe('locale (es, es-AR, pt-BR)');
    });

    it('is authorable on one field of an entity', () => {
        expect(EntitySchema.safeParse({ name: 'debtors', fields: [field('name'), field('language', 'locale')] }).success).toBe(true);
    });

    it('refuses an entity that marks two, since the person has one language', () => {
        const parsed = EntitySchema.safeParse({ name: 'debtors', fields: [field('lang_a', 'locale'), field('lang_b', 'locale')] });
        expect(parsed.success).toBe(false);
        expect(JSON.stringify(parsed.error?.issues)).toContain('at most one field');
    });
});
