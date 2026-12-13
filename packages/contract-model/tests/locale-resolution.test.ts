// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { resolveLanguage, resolveLocale, LOCALE_LINKS } from '../src/parser/locale-resolution';

describe('one locale resolution: each link wins over the ones below it, and says which one chose', () => {
    const all = {
        explicit: 'es',
        identityPreference: 'en',
        recordPreference: 'es',
        replyLanguage: 'es',
        transportHint: 'es',
    };

    it('names the links in the one order the seam fixes', () => {
        expect(LOCALE_LINKS).toEqual(['explicit', 'identity', 'record', 'reply_language', 'transport_hint', 'canonical']);
    });

    it('1: an explicit request wins over every declared preference', () => {
        expect(resolveLocale(all)).toEqual({ locale: 'es', source: 'explicit' });
        expect(resolveLocale({ ...all, explicit: 'en', identityPreference: 'es' })).toEqual({ locale: 'en', source: 'explicit' });
    });

    it('2a: the identity preference wins over the record field (the person speaking for themselves)', () => {
        const { explicit: _e, ...rest } = all;
        expect(resolveLocale({ ...rest, identityPreference: 'en', recordPreference: 'es' })).toEqual({ locale: 'en', source: 'identity' });
    });

    it('2b: the record field wins over what the exchange shows', () => {
        expect(resolveLocale({ recordPreference: 'en', replyLanguage: 'es', transportHint: 'es' })).toEqual({ locale: 'en', source: 'record' });
    });

    it('3: a detected reply language wins over the transport hint, and the hint over canonical', () => {
        expect(resolveLocale({ replyLanguage: 'es', transportHint: 'en' })).toEqual({ locale: 'es', source: 'reply_language' });
        expect(resolveLocale({ transportHint: 'es' })).toEqual({ locale: 'es', source: 'transport_hint' });
    });

    it('4: with no link, the canonical locale', () => {
        expect(resolveLocale({})).toEqual({ locale: 'en', source: 'canonical' });
    });

    it('a link that is not a locale the content has text in falls to the next one', () => {
        expect(resolveLocale({ explicit: 'fr', identityPreference: 'pt-BR', recordPreference: 'es-AR' })).toEqual({ locale: 'es', source: 'record' });
        expect(resolveLocale({ explicit: 'not a tag', identityPreference: 42 as never, transportHint: 'es' })).toEqual({ locale: 'es', source: 'transport_hint' });
        expect(resolveLocale({ identityPreference: '' })).toEqual({ locale: 'en', source: 'canonical' });
    });

    it('matches by the language subtag, whatever its case: es-AR, ES-ar, es-419 are es', () => {
        for (const tag of ['es-AR', 'ES-ar', 'es-419']) expect(resolveLocale({ identityPreference: tag })).toEqual({ locale: 'es', source: 'identity' });
    });

    it('a locale the content has no text in is skipped when the caller says what it has text in', () => {
        expect(resolveLocale({ recordPreference: 'es', transportHint: 'en' }, new Set(['en']))).toEqual({ locale: 'en', source: 'transport_hint' });
        expect(resolveLocale({ recordPreference: 'es' }, new Set(['en']))).toEqual({ locale: 'en', source: 'canonical' });
    });

    it('a language the reply is written in need not be a locale of the content: the caller names the set', () => {
        const replies = new Set(['en', 'es', 'fr']);
        expect(resolveLanguage({ replyLanguage: 'fr' }, replies)).toEqual({ language: 'fr', source: 'reply_language' });
        expect(resolveLanguage({ identityPreference: 'es', replyLanguage: 'fr' }, replies)).toEqual({ language: 'es', source: 'identity' });
    });
});
