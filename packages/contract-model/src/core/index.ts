// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/contract-model/core
 *
 * Cross-cutting primitives shared by every layer: branded IDs, primitive types,
 * base error hierarchy (DomainError extensions), shared port interfaces.
 *
 * Authorized consumers: any production package.
 */

// Branded IDs
export * from '../domain/ids.js';

// Confirmation token + challenge — single source
export * from '../domain/confirmation.js';

// Domain error hierarchy
export * from '../domain/constraint-vocabulary.js';
export * from '../domain/errors.js';
export * from '../domain/composite-errors.js';

// `domain/ports.ts` (IEntityRepository / IPermissionService /
// IEntitySerializer) stood here. All four had exactly ONE consumer in the repo —
// `createEntityEngineServices`, itself orphaned since ab6fac393 — and it was removed.
// `IEntityRepository` in particular declared the entity reads with NO `trx`, which is
// the signature that removal eliminated; left in place it reads as the live contract and
// invites re-deriving it. The concrete repositories in `data-access` are the contract.

// Locale primitives + localized content types
export {
    type Locale,
    CANONICAL_LOCALE,
    SUPPORTED_LOCALES,
    UnsupportedLocaleError,
    InvalidLocaleFilenameError,
    isSupportedLocale,
    languageSubtag,
    LANGUAGE_TAG_PATTERN,
    parseLocale,
    localeFromFilename,
    type LocaleFilenameParts,
} from '../parser/locale.js';
export {
    LOCALE_LINKS,
    resolveLanguage,
    resolveLocale,
    type ChosenLanguage,
    type ChosenLocale,
    type LocaleLinks,
    type LocaleSource,
    type SourceOfLinks,
} from '../parser/locale-resolution.js';
export type { LayoutBlock, LocaleBlock, LocalizedContent } from '../domain/types/localized-content.js';
export { resolveLocaleLabel, resolveLocaleAliases, aliasesOfEveryLocale, resolveControlMessage, resolveLocaleValues, buildCanonicalI18n, type ResolvedLabelPair } from '../domain/resolve-locale-label.js';
export { resolveEntityDisplayField, resolveReferenceDisplayField, resolveReferenceLookupField, type DisplayFieldEntity } from '../domain/resolve-display-field.js';

// Relational semantic persistence types
export {
    type ElementType,
    ELEMENT_TYPES,
    TENANT_METADATA_ELEMENT_NAME,
    ELEMENT_TYPES_WITH_SUB_NAME,
    isElementType,
    elementTypeRequiresSubName,
} from '../domain/types/element-type.js';
export type {
    SemanticsLabelEntry,
    SemanticsLabelEntryInput,
} from '../domain/types/semantics-label-entry.js';
