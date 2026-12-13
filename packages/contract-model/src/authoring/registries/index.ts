// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/contract-model/authoring/registries
 *
 * Enum-like type aliases for authoring registries (PolicyAction, FieldType,
 * FlowPolicyAction, LlmServicePolicyAction, etc.).
 *
 * Today these are TypeScript string-literal type aliases; no runtime `as
 * const` arrays exist for the named registries (`SEMANTIC_TRIGGERS`,
 * `REGULATORY_TAGS`, `CRITICALITY_LEVELS`). When such constants are
 * introduced, they will be added here.
 *
 * Boundary enforced by:
 *   - `lint-projection-closure`'s `authoringImport` rule
 */

export type { PolicyAction } from '../../domain/types/permission.js';
export type { FieldType } from '../../domain/types/schema.js';
export type { FlowPolicyAction } from '../../domain/types/flow.js';
export type { LlmServicePolicyAction } from '../../domain/types/llm-service.js';

// Inferred type aliases (the Zod schemas themselves live in /validators).
export type { ChannelName, IntentStatus } from '../../schemas/intent-foundation.js';
