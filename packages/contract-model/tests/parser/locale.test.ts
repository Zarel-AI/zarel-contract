// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    CANONICAL_LOCALE,
    InvalidLocaleFilenameError,
    SUPPORTED_LOCALES,
    UnsupportedLocaleError,
    isSupportedLocale,
    localeFromFilename,
    parseLocale,
} from '@zarel-ai/contract-model/core';
import { isErr, isOk } from '@zarel-ai/core';

describe('locale primitives (spec-039)', () => {
    describe('CANONICAL_LOCALE / SUPPORTED_LOCALES', () => {
        it('exposes en as the canonical locale', () => {
            expect(CANONICAL_LOCALE).toBe('en');
        });

        it('includes en and es in the supported set', () => {
            expect(SUPPORTED_LOCALES).toContain('en');
            expect(SUPPORTED_LOCALES).toContain('es');
        });

        it('keeps SUPPORTED_LOCALES immutable at runtime', () => {
            expect(Object.isFrozen(SUPPORTED_LOCALES)).toBe(true);
        });
    });

    describe('isSupportedLocale', () => {
        it.each(['en', 'es'])('returns true for supported locale %s', (locale) => {
            expect(isSupportedLocale(locale)).toBe(true);
        });

        it.each(['EN', 'ES', 'zz', 'pt-BR', '', null, undefined, 42, {}])(
            'returns false for unsupported / invalid value %p',
            (value) => {
                expect(isSupportedLocale(value)).toBe(false);
            },
        );
    });

    describe('parseLocale', () => {
        it('returns Ok(Locale) for a supported locale', () => {
            const result = parseLocale('es');
            expect(isOk(result)).toBe(true);
            if (isOk(result)) {
                expect(result.value).toBe('es');
            }
        });

        it('returns Err(UnsupportedLocaleError) for an unsupported locale', () => {
            const result = parseLocale('zz');
            expect(isErr(result)).toBe(true);
            if (isErr(result)) {
                expect(result.error).toBeInstanceOf(UnsupportedLocaleError);
                expect(result.error.value).toBe('zz');
                expect(result.error.code).toBe('unsupported_locale');
            }
        });

        it('returns Err for non-string input', () => {
            const result = parseLocale(undefined);
            expect(isErr(result)).toBe(true);
        });

        it('is case-sensitive (uppercase EN is not accepted)', () => {
            const result = parseLocale('EN');
            expect(isErr(result)).toBe(true);
        });
    });

    describe('localeFromFilename', () => {
        it('extracts (name, locale) from <name>.i18n.<locale>.yaml', () => {
            const result = localeFromFilename('sample.i18n.es.yaml');
            expect(isOk(result)).toBe(true);
            if (isOk(result)) {
                expect(result.value.name).toBe('sample');
                expect(result.value.locale).toBe('es');
            }
        });

        it('extracts from canonical locale en', () => {
            const result = localeFromFilename('support.i18n.en.yaml');
            expect(isOk(result)).toBe(true);
            if (isOk(result)) {
                expect(result.value).toEqual({ name: 'support', locale: 'en' });
            }
        });

        it('accepts .yml as well as .yaml', () => {
            const result = localeFromFilename('incident_response.i18n.en.yml');
            expect(isOk(result)).toBe(true);
        });

        it('strips leading directory paths', () => {
            const result = localeFromFilename('contracts/sample.i18n.es.yaml');
            expect(isOk(result)).toBe(true);
            if (isOk(result)) {
                expect(result.value.name).toBe('sample');
            }
        });

        it('returns InvalidLocaleFilenameError when filename has no .i18n. segment', () => {
            const result = localeFromFilename('sample.yaml');
            expect(isErr(result)).toBe(true);
            if (isErr(result)) {
                expect(result.error).toBeInstanceOf(InvalidLocaleFilenameError);
            }
        });

        it('returns InvalidLocaleFilenameError for completely unrelated filenames', () => {
            const result = localeFromFilename('foo.json');
            expect(isErr(result)).toBe(true);
            if (isErr(result)) {
                expect(result.error).toBeInstanceOf(InvalidLocaleFilenameError);
            }
        });

        it('returns UnsupportedLocaleError when the locale segment is unknown', () => {
            const result = localeFromFilename('sample.i18n.zz.yaml');
            expect(isErr(result)).toBe(true);
            if (isErr(result)) {
                expect(result.error).toBeInstanceOf(UnsupportedLocaleError);
            }
        });

        it('does not match double-locale segments', () => {
            // `sample.i18n.es.i18n.yaml` should fail — only one locale per file
            const result = localeFromFilename('sample.i18n.es.i18n.yaml');
            // It would match name="accounts.i18n.es", locale="i18n" — which fails support check
            expect(isErr(result)).toBe(true);
        });
    });
});
