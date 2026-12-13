// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * SemanticsLabelEntry — in-memory mirror of one row of
 * `contract."semantics/labels"`.
 *
 * Replaces the earlier inline `i18n JSONB` storage. A tenant's full
 * semantic plane is an array of these entries; the projection layer
 * indexes them in memory for O(1) label resolution.
 */

import type { Locale } from '../../parser/locale.js';
import type { ElementType } from './element-type.js';

export interface SemanticsLabelEntry {
    readonly tenantName: string;
    readonly locale: Locale;
    readonly elementType: ElementType;
    readonly elementName: string;
    readonly subName: string | null;
    readonly label: string | null;
    readonly description: string | null;
    /**
     * Deterministic control output. First-class semantic content,
     * non-null only on `topic_refusal`, `flow_on_completion`, `flow_on_error` and `channel_template` elements (a template's body in this locale); null
     * for every other element type. snake_case `control_message` at the YAML/DB boundary.
     */
    readonly controlMessage: string | null;
    /**
     * An entity's aliases in this locale (`entities.<name>.aliases`), non-null only on an entity's
     * own row (`element_type: 'entity'`, no sub_name), and never empty when present.
     */
    readonly aliases: readonly string[] | null;
    readonly semanticVersion: number;
    /**
     * Audit provenance (`created_by`, populated by the DB trigger from
     * `app.current_user`). Read-only: identifies who authored the row — the
     * platform actor for owner-role labels seeded by platform-api, or the publish
     * actor for tenant-authored domain labels. Consumed by the semantic-version
     * bumper (excludes platform-authored rows from the domain diff) and the
     * REPLACE wipe (preserves platform-authored rows). Optional because it is
     * meaningful only on DB-loaded rows (the repository's `mapRow` always
     * populates it from the NOT NULL column); synthetic in-memory entries built
     * for export/tree rendering omit it.
     */
    readonly createdBy?: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
}

/**
 * Subset of SemanticsLabelEntry used at write time — the repository computes
 * `createdAt`/`updatedAt` and the audit trigger stamps `createdBy` from
 * `app.current_user`, so callers only supply the intent. `semanticVersion` is
 * always the post-publish counter at write.
 */
export type SemanticsLabelEntryInput = Omit<SemanticsLabelEntry, 'createdAt' | 'updatedAt' | 'createdBy'>;
