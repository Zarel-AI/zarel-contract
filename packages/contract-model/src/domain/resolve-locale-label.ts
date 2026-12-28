// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Locale-resolution helper
 *
 * Given an `i18n` JSONB blob, a requested locale, and a name fallback, return
 * a flat `{ label, description? }` pair following the resolution chain:
 *
 *   1. requested locale (if present and has a `label`)
 *   2. canonical locale `en` (if present and has a `label`)
 *   3. `fallbackName` (always defined for resources keyed by name)
 *
 * Description follows the same chain but is optional throughout; if no locale
 * carries a description, the result omits it.
 */

import { ownValue } from '@zarel-ai/core';
import { CANONICAL_LOCALE, type Locale } from '../parser/locale.js';
import { ENTITY_ACTIONS, type EntityAction } from '../schemas/intent.js';
import type { LocaleBlock, LocalizedContent } from './types/localized-content.js';
import type { EntityOperationContent, EntityOperationTexts } from './types/entity-operations.js';

export interface ResolvedLabelPair {
    readonly label: string;
    readonly description?: string;
}

function readBlock(i18n: LocalizedContent | undefined, locale: Locale): LocaleBlock | undefined {
    if (!i18n) return undefined;
    return i18n[locale];
}

/**
 * Resolve `label`/`description` for a resource at projection time.
 *
 * The chain is intentionally simple — three slots, no recursion into other
 * locales beyond canonical. This is the right balance:
 * Spanish missing → English; English missing → name; any deeper fallback
 * implies the canonical-coverage invariant was violated, in which
 * case the import should have surfaced a warning.
 */
/**
 * Helper for constructing canonical (`en`) i18n blobs from legacy
 * flat label/description inputs. Provides a single allowlist-friendly
 * conversion site so callers do not need `as unknown as LocalizedContent`
 * casts (which lint:arch flags as unsafe). Returns `{}` when both inputs are
 * empty so callers can pass it through to repositories that DEFAULT to '{}'
 * on insert.
 */
export function buildCanonicalI18n(label?: string, description?: string): LocalizedContent {
    if (!label && !description) return {} as LocalizedContent;
    const en: { label?: string; description?: string } = {};
    if (label) en.label = label;
    if (description) en.description = description;
    return { en } as LocalizedContent;
}

/**
 * Resolve enum-value labels for a field at projection time, following the same
 * requested → canonical(`en`) chain as {@link resolveLocaleLabel}, per enum
 * option. Options with no label in either locale are omitted (the consumer
 * falls back to the raw value). Returns `undefined` when the field is not an
 * enum (no `options`) or no option carries a label.
 */
export function resolveLocaleValues(
    i18n: LocalizedContent | undefined,
    locale: Locale,
    options: readonly string[] | undefined,
): Readonly<Record<string, string>> | undefined {
    if (!options || options.length === 0) return undefined;
    const requested = readBlock(i18n, locale);
    const canonical = readBlock(i18n, CANONICAL_LOCALE);
    const out: Record<string, string> = {};
    for (const opt of options) {
        const label = ownValue(requested?.values ?? {}, opt) ?? ownValue(canonical?.values ?? {}, opt);
        if (label !== undefined) out[opt] = label;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Resolve a deterministic `control_message` — a `topic_refusal`'s refusal, a
 * `flow_on_completion`'s reply, a `flow_on_error`'s reply or a `channel_template`'s body. Follows the requested → canonical(`en`)
 * chain, but — unlike {@link resolveLocaleLabel} — has NO name-fallback slot:
 * a control message is policy-authored text with no sensible default. An
 * `undefined` return is semantic corruption the caller must name, never a cue to
 * improvise text: conversation-service raises a structured 5xx, and the flow
 * engine logs the completion or the failed step that has no reply.
 */
export function resolveControlMessage(
    i18n: LocalizedContent | undefined,
    locale: Locale,
): string | undefined {
    return readBlock(i18n, locale)?.controlMessage
        ?? readBlock(i18n, CANONICAL_LOCALE)?.controlMessage;
}

/**
 * What each generic record verb of an entity is for, in the words of ONE locale, resolved once
 * (`entities.<name>.operations.<verb>.description` in the sidecars): requested locale, then canonical.
 * A verb with no description is absent, never filled with a template, so every surface that renders
 * an entity's tools renders exactly this and builds no sentence of its own. Absent when no verb has one.
 */
export function resolveEntityOperations(
    operations: EntityOperationContent | undefined,
    locale: Locale,
): EntityOperationTexts | undefined {
    if (operations === undefined) return undefined;
    const out: Partial<Record<EntityAction, string>> = {};
    for (const verb of ENTITY_ACTIONS) {
        const content = operations[verb];
        const description = readBlock(content, locale)?.description ?? readBlock(content, CANONICAL_LOCALE)?.description;
        if (description !== undefined) out[verb] = description;
    }
    return Object.keys(out).length > 0 ? out : undefined;
}

export function resolveLocaleLabel(
    i18n: LocalizedContent | undefined,
    locale: Locale,
    fallbackName: string,
): ResolvedLabelPair {
    const requested = readBlock(i18n, locale);
    const canonical = readBlock(i18n, CANONICAL_LOCALE);

    const label =
        requested?.label
        ?? canonical?.label
        ?? fallbackName;

    const description =
        requested?.description
        ?? canonical?.description
        ?? undefined;

    if (description === undefined) {
        return { label };
    }
    return { label, description };
}

/**
 * The names a reader of `locale` calls a resource by besides its label: that locale's aliases,
 * then the canonical locale's, each once, ignoring case (the first spelling wins). The canonical
 * ones ride along because the canonical label does too — a reader may write the term the
 * contract's own language uses.
 */
export function resolveLocaleAliases(i18n: LocalizedContent | undefined, locale: Locale): readonly string[] {
    return uniqueIgnoringCase([
        ...(readBlock(i18n, locale)?.aliases ?? []),
        ...(locale === CANONICAL_LOCALE ? [] : readBlock(i18n, CANONICAL_LOCALE)?.aliases ?? []),
    ]);
}

/**
 * Every locale's aliases of a resource, each once, ignoring case: the canonical locale's first,
 * then the others in locale order, so the same rows give the same list whatever order they were
 * read in. For a reader whose language is not known yet — the topic gate judges a question
 * before anything answers it.
 */
export function aliasesOfEveryLocale(i18n: LocalizedContent | undefined): readonly string[] {
    if (!i18n) return [];
    const locales = (Object.keys(i18n).filter((k) => k !== 'layout') as Locale[])
        .sort((a, b) => (a === CANONICAL_LOCALE ? -1 : b === CANONICAL_LOCALE ? 1 : a.localeCompare(b)));
    return uniqueIgnoringCase(locales.flatMap((l) => readBlock(i18n, l)?.aliases ?? []));
}

function uniqueIgnoringCase(names: readonly string[]): readonly string[] {
    const seen = new Set<string>();
    return names.filter((name) => {
        const key = name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}
