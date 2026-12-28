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
 * Prefer a narrower sub-surface: `@zarel-ai/contract-model/authoring/schemas` (type shapes) or
 * `@zarel-ai/contract-model/authoring/validators` (Zod and validators).
 */

// Domain authoring types
export * from '../domain/types/index.js';

// Who produced a declaration, and the one rule each producer follows (QI-001): the only reader of a producer.
export * from '../domain/provenance/producer-rule.js';

// Parser & Zod schemas (ContractParser + all authoring Zod schemas)
export * from '../parser/index.js';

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
