// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Runtime types for the `actions` root.
 *
 * The RUNTIME projections; the declared shapes are `types/actions-and-process-model.ts` and the
 * zod schemas are `parser/actions-and-process-model-schemas.ts`. The `-runtime` suffix is load
 * bearing: a first pass named this file identically to its `types/` sibling on the theory that
 * "the directory distinguishes declared from projected, as it already does for the rest of this
 * pair". Measured — `comm -12` over the two directories — the only shared basename was `index.ts`.
 * There was no precedent, and two identically-named files resolving by directory is a
 * copy-an-import hazard. Every export here is already suffixed `*Runtime`; the file now matches.
 *
 * Formerly named `governance.ts`, after a top-level block that no longer exists — and
 * that never owned either of these: `process_model` and `actions` are their own roots and
 * always were. The name outliving the block is the shape the naming rule forbids (a name
 * says what it configures), and it is worse than cosmetic here: an agent grepping `governance`
 * lands on live types and concludes the dissolved block is still a thing.
 */

import type { LocalizedContent } from '../types/localized-content.js';
import type { McpToolInputRuntime } from './mcp-server.js';

export interface ActionDefinitionRuntime {
    name: string;
    entity: string;
    type: string;
    // Persisted multi-locale semantics. Loaders populate from
    // `row.i18n`; projections call `resolveLocaleLabel(i18n, locale, name)`
    // to derive a flat `description` for clients. Optional because
    // downstream consumers that only need the resolved `description` (e.g.
    // conversation-service.buildActionContext) construct ActionDefinitionRuntime
    // values from already-resolved projection output.
    i18n?: LocalizedContent;
    /** Transitional: pre-resolved canonical/locale-resolved
     * description. Projections set this; downstream consumers may read it. */
    description?: string;
    // `op` stays open (this is the projection of a JSONB column, not the authoring door).
    preconditions?: Array<{
        op: string;
        entity?: string;
        field?: string;
        values?: string[];
        scope?: 'owner' | 'any';
    }>;
    effects?: {
        // `value` removed from the schema. `effects.writes` is the closed list of the fields the
        // action writes, its whole input, and names no value: the entity layer is the sole
        // authority for written values.
        writes?: Array<{ entity: string; field: string }>;
    };
    /**
     * The arguments a call of this action carries, as its contract declares them — set for an
     * external tool's action, whose arguments no entity describes. A native action's
     * arguments are its entity's fields, so it carries none here.
     */
    inputs?: ReadonlyArray<McpToolInputRuntime>;
    // Opt-in MCP exposure (default false).
    expose_as_mcp_tool?: boolean;
}

