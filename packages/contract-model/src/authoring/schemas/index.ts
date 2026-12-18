// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/contract-model/authoring/schemas
 *
 * Type-shape surface for authoring entities, fields, policies, roles, actions,
 * flows, traces, bundles, dry-runs, and trust-keys. Consumers that
 * only need the *shape* of an authoring construct (not its Zod validator, not
 * its YAML serializer, not the broad TenantContract aggregate) import from
 * here.
 *
 * The build refuses a consumer that imports the broad authoring surface when
 * this narrower one would do.
 *
 * IMPORTANT — isolation by import path, NOT by strict type/value disjointness:
 *
 *   The underlying `domain/types/*.ts` files colocate Zod schemas alongside
 *   the type aliases they describe (e.g., `tool-catalog.ts` exports both
 *   `EntityToolDefinition` interface and `mapFieldToToolDefinition` function;
 *   `trace.ts` exports both `Trace` type and `TraceQueryFilterSchema` Zod const). Because this barrel uses `export * from '../../domain/types/index.js'`,
 *   those runtime values (`mapFieldToToolDefinition`, `contractEntityToEntityWithDetails`,
 *   `QueryFilterSchema`, `TraceQueryFilterSchema`,
 *   `CONSTRAINT_TYPES`, all Zod schemas in domain/types, etc.) ARE transitively
 *   reachable from `/schemas`.
 *
 *   This is intentional. Splitting at the source-file level would require
 *   bifurcating every `domain/types/*.ts` file, ballooning the diff and
 *   churning unrelated modules. The sub-surface boundary is enforced by the
 *   *import path* the consumer chooses (and the dep-cruiser rule that polices
 *   it), NOT by the per-symbol disjointness of `/schemas` vs `/validators`
 *   vs `/conversions` vs `/registries`.
 *
 *   What `/schemas` does NOT re-export (and cannot, by source-tree boundary):
 *
 *     - `ContractParser`, `validateContract`, the SlugSchema kit, the
 *       intent-foundation Zod kit — those live in `parser/`, surfaced via `/validators`.
 *     - `EntitySerializer`, serializer-diff/extractors/roles/yaml-import — those live in
 *       `serializer*.ts`, surfaced via `/conversions`.
 *
 *   A compile-time fitness test (`tests/authoring/sub-surface-isolation.test.ts`)
 *   asserts these directional boundaries with `@ts-expect-error`.
 */

// Domain authoring types — re-exports all 19 domain type files.
export * from '../../domain/types/index.js';
export { resolveFlowSchemas, declarationOfField } from '../../domain/flow-schema.js';

// Who produced a declaration, and the one rule each producer follows (QI-001): the only reader of a producer.
export * from '../../domain/provenance/producer-rule.js';

// The channel declaration SHAPE. It lives under `schemas/` beside its zod
// validator rather than in `domain/types/`, so the wildcard above does not reach it — but
// it is a declaration shape like every other name here, and `CapabilityBundle` (exported
// above) already carries it. Without this, the one consumer that authors channel
// declarations as data would have to reach for the BROAD `/authoring` barrel and pull the
// whole TenantContract aggregate to name one type.
export type { ChannelDeclaration } from '../../schemas/channels.js';

// Compilation context family — type aliases for the authoring compiler.
export type { ConversationScope, PolicyDefinition, RoleDefinition, StateMachineTransition, EntityDefinition, ContractEntityRules, ConversationTurn, TurnOrigin, PendingPrerequisiteContext, PendingConfirmationContext, CompilationContext, CompilationResult, ManagementOpDescriptor } from '../../domain/type-modules/compilation.js';

// Serializer-canonical type aliases. The `EntitySerializer` class lives in
// `/conversions`; consumers needing only the type shape import from here.
export type { AgentSurfaceConfig, FlowSections } from '../../serializer.js';

// SystemContract is a Zod-inferred aggregate type. The runtime SystemContractSchema
// lives in /validators; the type alias is surfaced here so type-only consumers
// (e.g., record-service import pipelines that handle parsed contracts) can
// migrate off the broad barrel.
export type { SystemContract, ContractRootName } from '../../parser/contract-schema.js';

// The two pseudo-roles. Surfaced HERE, alongside the declaration types,
// because the one-directional-layering check runs in the runtime plane —
// which the projection-closure lint bars from importing `/authoring` — and the rule it
// enforces is "a contributed declaration may name no role but these".
export { PSEUDO_ROLE_NAMES, BUILT_IN_ROLE_NAMES, isPseudoRole } from '../../parser/reserved-roles.js';

// Which grant pays for editing a contract ROOT. Surfaced HERE for the same
// reason as the pseudo-roles above: the dashboard is barred from the broad
// `/authoring` barrel, and this is the ONE answer it and the publish gate both read
// — a second copy in the SPA is what this replaced. It lives in `parser/` because
// it needs `keyof SystemContract`, and it reaches no parser VALUE, so nothing of the
// parser is pulled into a consumer's bundle by naming it.
export { sectionForRoot } from '../../parser/section-for-root.js';
export { REPLACEABLE_ROOTS, ImportReplacesSchema, ImportAddsSchema, carriedRoots, resolveImportReplaces, replacesCarriedBy, importScopeOf } from '../../parser/import-replaces.js';
export type { ReplaceableRoot, ImportReplaces, ImportAdds, ResolvedReplaces } from '../../parser/import-replaces.js';
// A `payments.services[]` name's one form: runtime-api judges a credential path by it.
export { PaymentServiceNameSchema } from '../../parser/payment-transition-schemas.js';
export type { PseudoRoleName } from '../../parser/reserved-roles.js';

/**
 * THE MCP TOOL-NAME VOCABULARY. An author must not collide with it, so the authoring
 * surface is where it belongs — the same reason `RESERVED_INTENT_NAMESPACES` sits beside it.
 * `mcp-server`, `tenant-context`, `cognitive-engine` and `flow-engine` all read it from here
 * rather than each keeping a copy; measured 2026-09-05, there were five and they disagreed.
 */
export { ENTITY_ACTIONS, ENTITY_ACTIONS_NAMING_A_TARGET, TARGET_NOT_NAMED_RULE, TARGET_NOT_NAMED_WORDS, type EntityAction } from '../../schemas/intent.js';
export {
    RECORD_VERB_TOOL_PREFIX,
    MANAGEMENT_TOOL_NAMES,
    WORKFLOW_TOOL_NAMES,
    asRecordVerb,
    composedToolNames,
    recordToolName,
    stateMachineToolNames,
    // The collision rule and the emission list, plus the TYPES their signatures name. The
    // functions were exported here without `ContractShape`, `ToolNameEmission` or
    // `ToolNameCollision`, so a consumer wanting to write `function reserve(c: ContractShape)` had
    // to reach past this barrel into the module path or restate the shape — which is the
    // re-spelling this whole module exists to remove, reintroduced by an incomplete export list.
    composedToolEmissions,
    toolNameCollisions,
    // The projection seam needs the SAME derivation the publish seam uses, not its own.
    aliasedRecordPairs,
    type ContractShape,
    type ToolNameCollision,
    type ToolNameEmission,
} from '../../schemas/mcp-tool-names.js';
export { selectorOf, selectAll, selectNone, only as selectOnly, type Selector } from '../../parser/selector-schema.js';
