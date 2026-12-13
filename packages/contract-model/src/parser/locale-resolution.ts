// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The ONE locale resolution: which language the engine addresses a person in.
 *
 * Every place that decides it declares the links it has to {@link resolveLocale} (or {@link resolveLanguage}
 * for a reply the model writes), and the ORDER is fixed here, never by a caller:
 *
 *   1. `explicit`             — `?locale=` or a per-turn override, only where there is a request;
 *   2. the person's declared preference:
 *      2a. `identityPreference` — the identity's `preferences.language`;
 *      2b. `recordPreference`   — the tenant record's `format: locale` field;
 *      2a wins over 2b: it is the person speaking for themselves, and the record covers the people the tenant
 *      reaches who have no identity;
 *   3. what the exchange shows:
 *      `replyLanguage` — the language detected in the conversation, then
 *      `transportHint` — what the transport says of the person;
 *   4. the canonical locale.
 *
 * A link counts only if it maps, by its language subtag (`es-AR` → `es`, {@link languageSubtag}), to a language
 * the content has text in; one that does not falls to the next link, never to a text in another language than
 * the person's. A caller that has no request, no identity or no record simply omits the link.
 */
import { languageSubtag, SUPPORTED_LOCALES, CANONICAL_LOCALE, type Locale } from './locale.js';

/** The links, best first. The fixed order of the resolution. */
export const LOCALE_LINKS = ['explicit', 'identity', 'record', 'reply_language', 'transport_hint', 'canonical'] as const;

export type LocaleSource = typeof LOCALE_LINKS[number];

/** The links a caller has. Each is a language tag as the source holds it (`es`, `es-AR`) and is read as untrusted. */
export interface LocaleLinks {
    readonly explicit?: unknown;
    readonly identityPreference?: unknown;
    readonly recordPreference?: unknown;
    readonly replyLanguage?: unknown;
    readonly transportHint?: unknown;
}

/** The source each link names, in the order of the resolution. */
const SOURCE_OF_LINK = {
    explicit: 'explicit',
    identityPreference: 'identity',
    recordPreference: 'record',
    replyLanguage: 'reply_language',
    transportHint: 'transport_hint',
} as const satisfies Record<keyof LocaleLinks, Exclude<LocaleSource, 'canonical'>>;

const LINK_ORDER = (Object.keys(SOURCE_OF_LINK) as Array<keyof LocaleLinks>).map((key) => [key, SOURCE_OF_LINK[key]] as const);

/** The sources a caller's links can name: the ones it declares, and the canonical one. A caller's evidence is typed by it. */
export type SourceOfLinks<L extends LocaleLinks> = typeof SOURCE_OF_LINK[keyof L & keyof LocaleLinks] | 'canonical';

export interface ChosenLanguage<S extends LocaleSource = LocaleSource> {
    readonly language: string;
    readonly source: S;
}

/** The language of the first link that is one of `available`, else the canonical one. */
export function resolveLanguage<L extends LocaleLinks>(links: L, available: ReadonlySet<string>): ChosenLanguage<SourceOfLinks<L>> {
    for (const [key, source] of LINK_ORDER) {
        const value = links[key];
        const language = typeof value === 'string' ? languageSubtag(value) : undefined;
        if (language !== undefined && available.has(language)) return { language, source } as ChosenLanguage<SourceOfLinks<L>>;
    }
    return { language: CANONICAL_LOCALE, source: 'canonical' };
}

export interface ChosenLocale<S extends LocaleSource = LocaleSource> {
    readonly locale: Locale;
    readonly source: S;
}

/**
 * The locale to address a person in. `available` is the locales the content has text in; absent, every supported
 * one (the canonical locale is always one, and the answer when no link is).
 */
export function resolveLocale<L extends LocaleLinks>(links: L, available: ReadonlySet<string> = new Set(SUPPORTED_LOCALES)): ChosenLocale<SourceOfLinks<L>> {
    const { language, source } = resolveLanguage(links, available);
    return { locale: language as Locale, source };
}
