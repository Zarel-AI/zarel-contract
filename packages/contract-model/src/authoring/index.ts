// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/contract-model/authoring
 *
 * Broad authoring barrel — the only sub-surface allowed to expose the full
 * TenantContract aggregate type. Authoring Zod schemas, ContractParser, full
 * TenantContract, UserContractView, all ContractEntity / RoleRecord /
 * FlowDefinition / etc. authoring shapes.
 *
 * Authorized consumers: governance (spec-replayer + dry-run), runtime-api / contract-api
 * authoring routes (`routes/management.ts`, `routes/contracts/*`,
 * `routes/runtime/trace-replay.ts`, `routes/runtime/trace-bundle.ts`),
 * tenant-context (projection builders + contract loader), data-access
 * (loader queries). Enforced by `lint-projection-closure`'s `authoringImport`
 * rule, file by file.
 *
 * The broad surface was split (2026-05-12) into four narrower sub-surfaces
 * which other consumers should prefer:
 *
 *   - `@zarel-ai/contract-model/authoring/schemas`     — type aliases only
 *   - `@zarel-ai/contract-model/authoring/validators`  — Zod + validators
 *   - `@zarel-ai/contract-model/authoring/conversions` — YAML/JSON
 *   - `@zarel-ai/contract-model/authoring/registries`  — enum-like aliases
 *
 * The broad barrel below remains the source of truth for every symbol; the
 * sub-surface barrels selectively re-export from the same underlying source
 * modules (no source files moved). Backwards compatibility is preserved:
 * every symbol available before the split remains available here.
 */

// Domain authoring types (19 files: permission, record, schema, authorization,
// tool-catalog, assistant, governance, topic, tenant-contract, flow,
// import, interaction, llm-service, trace, spec-diff, bundle, dry-run, trust-keys)
export * from '../domain/types/index.js';

// Who produced a declaration, and the one rule each producer follows (QI-001): the only reader of a producer.
export * from '../domain/provenance/producer-rule.js';

// Compilation & entity authoring shapes (CompilationContext, EntityDefinition,
// StateMachineDefinition, etc. — type-modules/compilation.ts)
//
// Excluded (sourced from serializer.ts to match the original surface):
// TreatmentBehavior, LLMConfig, FieldDefinition.
export type { ConversationScope, PolicyDefinition, RoleDefinition, StateMachineTransition, EntityDefinition, ContractEntityRules, ConversationTurn, PendingPrerequisiteContext, PendingConfirmationContext, CompilationContext, CompilationResult, ManagementOpDescriptor } from '../domain/type-modules/compilation.js';

// Parser & Zod schemas (ContractParser + all authoring Zod schemas)
export * from '../parser/index.js';

// Codegen renderers derived from the declaration-kind catalog
export * from '../codegen/secret-kind-artifacts.js';
export * from '../codegen/secret-owners.js';
export * from '../codegen/capability-grant-artifacts.js';
export * from '../codegen/producer-ddl-artifacts.js';

// Serializer suite
//
// We expose only the four serializer-canonical types + the EntitySerializer
// class, matching the pre-split surface (see legacy src/index.ts).
export { EntitySerializer } from '../serializer.js';
export type { AgentSurfaceConfig, FlowSections } from '../serializer.js';
export * from '../serializer-diff.js';
export * from '../serializer-extractors.js';
export * from '../serializer-roles.js';
export * from '../serializer-yaml-import.js';

// Tool-catalog Zod schemas (authoring shape; runtime user-scoped projection lives elsewhere)
export * from '../schemas/tool-catalog.js';

// Intent-foundation Zod schemas (authoring schema kit shared with intent sub-surface)
//
// Note: intent-foundation.ts also exports `QueryFilter`/`QueryFilterSchema`,
// which clash with the canonical record.ts versions already exposed via
// `domain/types/index.js`. The intent-specific filter shape belongs to the
// runtime and is not exported here.
export { ActorTypeSchema, ChannelNameSchema, IntentStatusSchema, ActorContextSchema, IntentSourceSchema, QueryOperatorSchema, PaginationSchema, BaseIntentSchema, ValidationErrorSchema, ValidationResultSchema, createTimestamp } from '../schemas/intent-foundation.js';
// Tenant-declared channels (`channels:` section).
export {
    ChannelDeclarationSchema,
    ChannelTemplateSchema,
    ChannelTemplateVariableSchema,
    ChannelsSectionSchema,
} from '../schemas/channels.js';
export type { ChannelDeclaration } from '../schemas/channels.js';
export type { ChannelName, IntentStatus, ActorContext, ValidationError, ValidationResult } from '../schemas/intent-foundation.js';

// ============================================================================
// Authoring contract provider interface
// ============================================================================
// Authoring/snapshot/diff/apply/publish routes consume this interface so
// runtime/governance code paths cannot accidentally consume the full
// TenantContract through type inference. It is wired into the
// authoring routes.

export type { TenantAuthoringContractProvider } from './tenant-authoring-contract-provider.js';
