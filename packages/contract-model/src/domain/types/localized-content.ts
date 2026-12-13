// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Localized content types.
 *
 * `LocalizedContent` is the in-memory shape consumed by the resolver
 * (`resolve-locale-label.ts`) and the projection layer. It maps locale
 * codes to per-locale blocks (label, description, enum value labels,
 * state labels).
 *
 * **Persistence handoff**: this type is no longer
 * the DB row shape. Per-row `i18n JSONB` columns were dropped; semantic
 * content lives in `contract."semantics/labels"` as
 * `SemanticsLabelEntry[]`. The projection loader (tenant-context)
 * reads entries from the new table and rebuilds the in-memory
 * `LocalizedContent` map at resolution time.
 *
 * In short: persistence boundary uses `SemanticsLabelEntry`; the
 * resolver / catalog code keeps consuming `LocalizedContent` unchanged.
 */

import type { Locale } from '../../parser/locale.js';

/**
 * Per-locale block shape. All inner keys are optional; absence means "fall
 * back through the resolution chain" (other-locale → canonical → name).
 *
 * - `label` / `description` apply to every resource type
 * - `values` keys an enum-typed field's allowed values to localized labels
 * - `states` keys a state-machine field's states to localized labels
 * - `transitions` keys `<from>__<to>` to localized transition labels (only
 *   present on `entities/fields/transitions` rows whose parent field has
 *   state-machine config)
 */
export interface LocaleBlock {
    readonly label?: string;
    readonly description?: string;
    /** An entity's aliases in this locale (`entities.<name>.aliases`); present only on an entity's block. */
    readonly aliases?: readonly string[];
    /**
     * Deterministic control output: a `topic_refusal`'s refusal, a
     * `flow_on_completion`'s reply or a `flow_on_error`'s reply or a `channel_template`'s body in that locale. Present only on those blocks; resolved via
     * `resolveControlMessage` (requested → canonical, no name fallback).
     */
    readonly controlMessage?: string;
    readonly values?: Readonly<Record<string, string>>;
    readonly states?: Readonly<Record<string, string>>;
    readonly transitions?: Readonly<Record<string, { readonly label?: string; readonly description?: string }>>;
}

/**
 * Locale-agnostic UI position store.
 *
 * Persisted under the special top-level key `layout` (not a `Locale`),
 * alongside the per-locale blocks. Currently only state-machine graphs use
 * this: `nodes[stateName] = { x, y }` carries operator-saved node
 * coordinates. When absent, the StateMachineViewer falls back to dagre
 * auto-layout. Locale-agnostic because graph node
 * positions don't change between en/es.
 */
export interface LayoutBlock {
    readonly nodes?: Readonly<Record<string, { readonly x: number; readonly y: number }>>;
}

/**
 * Locale-indexed map. Keys are `Locale` values (e.g., `en`, `es`); inner
 * blocks may carry any subset of the per-locale fields above, plus an
 * optional `layout` top-level sibling (not a locale).
 *
 * This is now an in-memory shape, not a DB shape.
 * The projection loader assembles it from `SemanticsLabelEntry[]` rows
 * loaded from `contract."semantics/labels"`. Empty map means "no
 * localized content recorded yet" — `resolveLocaleLabel` then falls back
 * to the resource's `name` field.
 */
export type LocalizedContent = Readonly<Record<Locale, LocaleBlock>> & {
    readonly layout?: LayoutBlock;
};
