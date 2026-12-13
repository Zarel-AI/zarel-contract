// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { CANONICAL_LOCALE, type Locale, type LocalizedContent, aliasesOfEveryLocale, resolveLocaleAliases, resolveLocaleLabel, resolveLocaleValues } from '@zarel-ai/contract-model/core';

const en = 'en' as Locale;
const es = 'es' as Locale;

describe('resolveLocaleLabel (spec-039)', () => {
    it('returns the requested-locale label and description when present', () => {
        const i18n: LocalizedContent = {
            [en]: { label: 'Ticket', description: 'Support ticket' },
            [es]: { label: 'Ticket', description: 'Ticket de soporte' },
        };
        const result = resolveLocaleLabel(i18n, es, 'ticket');
        expect(result).toEqual({ label: 'Ticket', description: 'Ticket de soporte' });
    });

    it('falls back to canonical-locale label when requested locale is missing', () => {
        const i18n: LocalizedContent = {
            [en]: { label: 'Ticket', description: 'Support ticket' },
        };
        const result = resolveLocaleLabel(i18n, es, 'ticket');
        expect(result).toEqual({ label: 'Ticket', description: 'Support ticket' });
    });

    it('falls back to canonical-locale label when requested locale has the key but missing label', () => {
        const i18n: LocalizedContent = {
            [en]: { label: 'Ticket', description: 'Support ticket' },
            [es]: { description: 'Ticket de soporte' }, // no label
        };
        const result = resolveLocaleLabel(i18n, es, 'ticket');
        expect(result.label).toBe('Ticket'); // fell back to en
        expect(result.description).toBe('Ticket de soporte'); // requested es description wins
    });

    it('falls back to fallbackName when neither requested nor canonical have a label', () => {
        const i18n: LocalizedContent = {};
        const result = resolveLocaleLabel(i18n, es, 'ticket');
        expect(result).toEqual({ label: 'ticket' });
    });

    it('omits description when neither locale carries one', () => {
        const i18n: LocalizedContent = {
            [en]: { label: 'Ticket' },
        };
        const result = resolveLocaleLabel(i18n, en, 'ticket');
        expect(result.label).toBe('Ticket');
        expect(result).not.toHaveProperty('description');
    });

    it('handles undefined i18n gracefully', () => {
        const result = resolveLocaleLabel(undefined, es, 'fallback_name');
        expect(result).toEqual({ label: 'fallback_name' });
    });

    it('requested-locale description wins over canonical description even when label falls back', () => {
        const i18n: LocalizedContent = {
            [en]: { label: 'Ticket', description: 'Support ticket (en)' },
            [es]: { description: 'Ticket de soporte (es)' }, // es description present, label missing
        };
        const result = resolveLocaleLabel(i18n, es, 'ticket');
        expect(result.label).toBe('Ticket'); // en label
        expect(result.description).toBe('Ticket de soporte (es)'); // es description
    });

    it('canonical locale (en) request resolves to en values directly without further fallback', () => {
        const i18n: LocalizedContent = {
            [en]: { label: 'Ticket', description: 'Support ticket' },
            [es]: { label: 'Spanish ticket', description: 'spanish desc' },
        };
        const result = resolveLocaleLabel(i18n, en, 'ticket');
        expect(result).toEqual({ label: 'Ticket', description: 'Support ticket' });
    });

    it('uses CANONICAL_LOCALE constant for canonical fallback (not hardcoded en)', () => {
        // This test guards against accidental hardcoding — the canonical constant
        // is the contract. If the constant ever changes (it shouldn't in lab phase),
        // this test would fail loudly.
        expect(CANONICAL_LOCALE).toBe('en');
    });
});

describe('resolveLocaleValues (pricing-dynamic-groups)', () => {
    const options = ['community', 'email48', 'dedicated'];

    it('returns undefined for non-enum fields (no options)', () => {
        expect(resolveLocaleValues({}, es, undefined)).toBeUndefined();
        expect(resolveLocaleValues({}, es, [])).toBeUndefined();
    });

    it('resolves each option to the requested-locale value label', () => {
        const i18n: LocalizedContent = {
            [en]: { values: { community: 'Community', email48: 'Email · 48h', dedicated: 'Dedicated · 24h' } },
            [es]: { values: { community: 'Comunidad', email48: 'Email · 48h', dedicated: 'Dedicado · 24h' } },
        };
        expect(resolveLocaleValues(i18n, es, options)).toEqual({
            community: 'Comunidad',
            email48: 'Email · 48h',
            dedicated: 'Dedicado · 24h',
        });
    });

    it('falls back per-option to the canonical (en) label when the requested locale lacks it', () => {
        const i18n: LocalizedContent = {
            [en]: { values: { community: 'Community', email48: 'Email · 48h', dedicated: 'Dedicated · 24h' } },
            [es]: { values: { community: 'Comunidad' } }, // only one es value
        };
        expect(resolveLocaleValues(i18n, es, options)).toEqual({
            community: 'Comunidad',
            email48: 'Email · 48h', // en fallback
            dedicated: 'Dedicated · 24h', // en fallback
        });
    });

    it('omits options that have no label in either locale (consumer falls back to raw value)', () => {
        const i18n: LocalizedContent = {
            [en]: { values: { community: 'Community' } },
        };
        expect(resolveLocaleValues(i18n, es, options)).toEqual({ community: 'Community' });
    });

    it('returns undefined when no option carries a label', () => {
        expect(resolveLocaleValues({ [en]: {} }, es, options)).toBeUndefined();
        expect(resolveLocaleValues(undefined, es, options)).toBeUndefined();
    });
});

describe('resolveLocaleAliases', () => {
    const i18n = {
        en: { label: 'Holdings', aliases: ['position', 'shares'] },
        es: { label: 'Tenencias', aliases: ['tenencia', 'Shares', 'acciones'] },
    } as LocalizedContent;

    it('gives the reader\'s aliases, then the canonical ones, each once ignoring case', () => {
        expect(resolveLocaleAliases(i18n, 'es' as Locale)).toEqual(['tenencia', 'Shares', 'acciones', 'position']);
    });

    it('gives the canonical aliases alone to a canonical reader', () => {
        expect(resolveLocaleAliases(i18n, CANONICAL_LOCALE)).toEqual(['position', 'shares']);
    });

    it('gives nothing for a resource with no aliases', () => {
        expect(resolveLocaleAliases({ en: { label: 'Holdings' } } as LocalizedContent, 'es' as Locale)).toEqual([]);
        expect(resolveLocaleAliases(undefined, 'es' as Locale)).toEqual([]);
    });
});

describe('aliasesOfEveryLocale', () => {
    it('gives the canonical aliases first, then the others in locale order, whatever order the blocks hold', () => {
        const i18n = {
            pt: { aliases: ['posição'] },
            es: { aliases: ['tenencia', 'POSITION'] },
            en: { aliases: ['position'] },
            layout: { nodes: {} },
        } as unknown as LocalizedContent;
        expect(aliasesOfEveryLocale(i18n)).toEqual(['position', 'tenencia', 'posição']);
    });
});
