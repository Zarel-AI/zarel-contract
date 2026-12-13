// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Locale primitives
 *
 * The locale code that addresses a row of `i18n` JSONB content. `Locale` is a
 * branded `string` so any code path that needs locale-resolved labels must go
 * through `parseLocale` (or accept an already-branded value from upstream).
 *
* Canonical locale = `en`. The resolution chain is `locale-resolution.ts`, the one seam:
 *   `explicit` → the person's declared preference → what the exchange shows → CANONICAL_LOCALE
 */

import { declared, DomainError, err, ok, rowValue, type Result } from '@zarel-ai/core';
import { LANGUAGE_TAG_PATTERN } from '../field-types/string-formats.js';

export { LANGUAGE_TAG_PATTERN };

export type Locale = string & { readonly __brand: 'Locale' };

export const CANONICAL_LOCALE: Locale = 'en' as Locale;

// Closed set. Extended when needed.
export const SUPPORTED_LOCALES: readonly Locale[] = Object.freeze([
    'en',
    'es',
] as Locale[]);

/**
 * The language subtag of a language tag, lower-cased (`es-AR` → `es`), or `undefined` when the value is no language tag.
 * The ONE normalization that matches a person's language to the contract's locales: the recipient's declared locale and the
 * transport's hint both go through it.
 */
export function languageSubtag(value: string): string | undefined {
    const match = LANGUAGE_TAG_PATTERN.exec(value);
    return match?.[1]?.toLowerCase();
}

export class UnsupportedLocaleError extends DomainError {
    public constructor(public readonly value: string) {
        super('unsupported_locale', 'unsupported locale', { locale: rowValue(value), supported: SUPPORTED_LOCALES.map(declared) });
        this.name = 'UnsupportedLocaleError';
    }
}

export class InvalidLocaleFilenameError extends DomainError {
    public constructor(public readonly value: string) {
        super('invalid_locale_filename', 'the filename is not a semantic-locale file, whose pattern is <name>.i18n.<locale>.yaml', { filename: rowValue(value) });
        this.name = 'InvalidLocaleFilenameError';
    }
}

export function isSupportedLocale(value: unknown): value is Locale {
    return typeof value === 'string' && (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Validate a string against the supported-locales set.
 *
 * Returns `Result<Locale, UnsupportedLocaleError>` so callers (API middleware,
 * SDK, CLI) handle the failure mode explicitly instead of throwing across
 * layer boundaries.
 */
export function parseLocale(value: unknown): Result<Locale, UnsupportedLocaleError> {
    if (typeof value !== 'string' || !isSupportedLocale(value)) {
        const s = typeof value === 'string' ? value : String(value);
        return err(new UnsupportedLocaleError(s));
    }
    return ok(value as Locale);
}

// Match `<name>.i18n.<locale>.yaml` where <locale> must be in SUPPORTED_LOCALES.
// The structural file is `<name>.yaml` (no `.i18n.` segment).
const LOCALE_FILENAME_PATTERN = /^(?<name>[^/\\]+?)\.i18n\.(?<locale>[a-zA-Z][a-zA-Z0-9_-]*)\.ya?ml$/i;

export interface LocaleFilenameParts {
    readonly name: string;
    readonly locale: Locale;
}

/**
 * Extract `(name, locale)` from a semantic YAML filename.
 *
 * Returns `Err(InvalidLocaleFilenameError)` if the filename does not match the
 * `<name>.i18n.<locale>.yaml` shape. Returns `Err(UnsupportedLocaleError)` if
 * the locale segment exists but is not in `SUPPORTED_LOCALES` — the importer
 * treats this as a hard error.
 *
 * Files that match the structural pattern (`<name>.yaml` with no `.i18n.`
 * segment) are NOT valid input here; callers detect those via the absence of
 * `.i18n.` separately.
 */
export function localeFromFilename(filename: string): Result<LocaleFilenameParts, InvalidLocaleFilenameError | UnsupportedLocaleError> {
    // Strip any leading directory path; we only care about the basename.
    const base = filename.split(/[/\\]/).pop() ?? filename;
    const match = LOCALE_FILENAME_PATTERN.exec(base);
    if (!match || !match.groups) {
        return err(new InvalidLocaleFilenameError(filename));
    }
    const { name, locale } = match.groups;
    if (!isSupportedLocale(locale)) {
        return err(new UnsupportedLocaleError(locale));
    }
    return ok({ name, locale: locale as Locale });
}
