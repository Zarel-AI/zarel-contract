// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Action domain types — the DECLARED shapes. The runtime
 * projections of the same root are the sibling `type-modules/actions-and-process-model-runtime.ts`.
 *
 * Named `governance.ts` until now, after a since-dissolved block — and one these types were
 * never part of: `ActionDefinition` and `PreconditionRule` belong to the
 * `actions` root, which stands on their own and always did. The previous
 * pass deleted `GovernanceConfig` (with `GovernanceConfigSchema`, `GovernanceConfigRuntime` and
 * the parity gate holding those two in step) and deferred the rename for "its own blast
 * radius"; measured when it was finally done, that radius was four import lines.
 */

import type { LocalizedContent } from './localized-content.js';

// ============================================================================
// CRITICALITY & RISK
// ============================================================================

// ============================================================================
// TOOL HINTS (per-entity LLM guidance)
// ============================================================================

export interface ToolHints {
    readonly when_to_use?: string;
    readonly when_not_to_use?: string;
    readonly prerequisites?: string;
}

// ============================================================================
// PRECONDITION DSL
// ============================================================================

// An action precondition asks about RECORDS; `entity_exists` is the one operator.
export type PreconditionOp = 'entity_exists';

export interface PreconditionRule {
    readonly op: PreconditionOp;
    readonly entity: string;
    readonly scope?: 'owner' | 'any';
}

// ============================================================================
// ACTION EFFECTS
// ============================================================================

// `value` removed. `effects.writes` names the fields the action writes, its whole input,
// and never a value — the entity layer (field default, state-machine transitions, payload
// validation) is the sole authority for written values.
export interface ActionEffectWrite {
    readonly entity: string;
    readonly field: string;
}

export interface ActionEffects {
    readonly writes?: ActionEffectWrite[];
}

// ============================================================================
// ACTION RISK
// ============================================================================

// ============================================================================
// ACTION DEFINITION (first-class citizen)
// ============================================================================

export interface ActionDefinition {
    readonly name: string;
    readonly entity: string;
    readonly type: string;
    // i18n replaces description
    readonly i18n: LocalizedContent;
    readonly preconditions?: PreconditionRule[];
    readonly effects?: ActionEffects;
    // Opt-in MCP exposure (default false).
    readonly expose_as_mcp_tool?: boolean;
}

