// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Zod schemas for the `actions` root — the PARSER half. The
 * declared TS shapes are `domain/types/actions-and-process-model.ts`; the runtime projections are
 * `domain/type-modules/actions-and-process-model-runtime.ts`.
 *
 * Named `governance-schemas.ts` until that block was dissolved, and it was the LARGEST
 * carrier of the dead name — five in-package importers plus two contract-api routes and two
 * lint gates addressing it by path. The first pass at this rename measured "four import lines"
 * and stopped at the two files it had looked at; the grep the rename exists to fix still hit
 * here, which is the whole point of the rule (a name says what it configures).
 */

import { z } from 'zod';
import { EntityNameSchema, SlugSchema } from './common.js';

// `scoring_weights` and `planning_adaptive_triggers` were retired from this file.
//
// A number belongs in a contract when it BOUNDS something continuous someone
// pays for, or THRESHOLDS evidence someone reported. Six relevance weights are neither — nothing
// reported the score, the platform manufactured it — and the schema supplied a DEFAULT for it,
// which is the shape forbidden for a scored value. Measured before removal: the
// weights changed no decision under any of six vectors, and the threshold their score fed was
// unreachable by construction (ceiling 0.5923 against a declared floor of 0.7), so the first
// adaptive trigger was the constant `true` and the other two never evaluated.
//
// The `.refine` that required the six to sum to 1.0 could not see the defect it looked like it
// was guarding: BOTH default vectors summed to 1.0, and which one applied depended on whether
// the contract wrote any key at all.

// ============================================================================
// THE DISSOLVED `governance:` BLOCK
// ============================================================================
//
// There is deliberately no `GovernanceConfigSchema` any more. The block held five unrelated
// subjects behind one authorizable section, and it was named for WHY its contents existed
// ("they are rules") rather than for what they configure — the defect already fixed for
// `runtime:`, applied to the root that fix did not reach.
//
// Nothing was renamed into a new root. What survives went to roots that already existed and are
// already named for what they configure:
//
//   enforcement_mode          -> deleted: an action's own rules always bind strictly
//   planning_limits.max_steps -> `quotas[].max_chained_actions_per_turn`, per role, ENFORCED
//   composite_limits.*        -> `quotas[].composite_write.*`, per role
//   execution_limits.*        -> `quotas[].composite_write.max_duration_ms`
//
// Twelve keys were retired outright and none replaced by an equivalent knob: six scoring
// weights, three adaptive triggers, the cumulative-TRI ceiling, the planning-mode enum and the
// envelope size cap. The criterion that decided it — a number belongs
// in a contract when it bounds something continuous someone pays for, or thresholds evidence
// someone reported.

/**
 * How strongly a declared rule binds — the vocabulary, spelled once for the callers that must
 * VALIDATE against it rather than merely parse with it.
 *
 * `contract.constraints.enforcement` carries a DB CHECK, so a value the admin route waves through
 * surfaces as a 23514 and a 500 instead of a 400. The route needs the members at runtime;
 * exporting them beside the schema is what keeps its check and this declaration from becoming two
 * lists.
 */
export const ENFORCEMENT_MODES = ['strict', 'advisory'] as const;
export const EnforcementSchema = z.enum(ENFORCEMENT_MODES);

// ============================================================================
// PRECONDITION DSL SCHEMA
// ============================================================================

/**
 * An action's precondition asks about RECORDS, and `entity_exists` is the one operator: a record's state is the
 * transitions' and the checks', and a phase gate is deleted with the process model.
 */
export const PreconditionRuleSchema = z.object({
    op: z.enum(['entity_exists']),
    entity: SlugSchema, // `contract.actions.preconditions` JSONB — no width to mirror
    scope: z.enum(['owner', 'any']).optional(),
});

// ============================================================================
// ACTION DEFINITION SCHEMA (first-class actions)
// ============================================================================

// `effects.writes[].value` removed. `effects.writes` is the closed list of the fields the action
// writes, its whole input (`actionWritesViolations`), and names no value: the entity layer
// (field default, state-machine transitions, payload validation) is the sole authority for
// post-action values. `.strict()` rejects any unknown key — including legacy
// `value:` — which the contract validator wraps in a friendly removal message.
export const ActionEffectWriteSchema = z.object({
    // `contract.actions.effects` JSONB — no width to mirror; see the note above.
    entity: SlugSchema,
    field: z.string(),
}).strict();

export const ActionEffectsSchema = z.object({
    writes: z.array(ActionEffectWriteSchema).optional(),
}).strict();

// `description` (action semantic) moved to sibling
// `*.i18n.<locale>.yaml` under `actions.<name>.description`.
export const ActionDefinitionSchema = z.object({
    name: SlugSchema,
    entity: EntityNameSchema,
    // `.min(1)`, and it is the SHARED authority that gets it. An action whose
    // `type` is the empty string is inert by construction: every consumer does closed-set
    // membership and fails closed — `asPolicyAction` answers `undefined`, the MCP tool backend
    // and the action-surface resolver `continue`, the intent handler errors. So a publish
    // answered 2xx over a declaration that can never be offered.
    //
    // It was refused at the REST door and accepted at the YAML one — `coerceActionBody` checked
    // `input.type.length === 0`. Restoring that check at the route ALONE would have put the two
    // doors back into disagreement, which is what this arc removes; the empty string is
    // meaningless on both, so the rule belongs where both read it. Measured before tightening:
    // ZERO actions with an empty or blank `type` in `contracts/` and zero in the database.
    type: z.string().min(1),
    preconditions: z.array(PreconditionRuleSchema).optional(),
    effects: ActionEffectsSchema.optional(),
    // Opt-in MCP exposure. When true, the action is registered as
    // an MCP tool under its name and the corresponding generic CRUD tool
    // (`<verb>_<entity>`) is suppressed from the tool list. Off when absent, so
    // existing tenants keep their current MCP surface.
    //
    // Optional, and NOT defaulted — persistence is what would spring the trap. `.default(false)` materialises the key on parse, so once the property
    // is PERSISTED and EXPORTED (it once was neither) every action of every contract round-
    // trips carrying `expose_as_mcp_tool: false` that its author never wrote, and a publication diff
    // reports a modification on every action on first publish. Absence already reads as "not
    // exposed" at every reader — `tool-backend.ts` compares against `true`, never against `false`
    // — so the default bought nothing and would have cost the round trip.
    expose_as_mcp_tool: z.boolean().optional(),
}).strict();
