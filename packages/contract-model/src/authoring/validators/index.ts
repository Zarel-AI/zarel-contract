// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/contract-model/authoring/validators
 *
 * Zod schemas + validation functions for authoring contracts. Transitively
 * pulls Zod; consumers know they are paying that runtime cost.
 *
 * Authorized consumer profile: callers that need to validate authoring input
 * (parsing user-submitted YAML, validating API request bodies against the
 * authoring schema kit).
 *
 * Boundary enforced by:
 *   - `lint-projection-closure`'s `authoringImport` rule
 */

// Full parser + Zod schema suite.
export * from '../../parser/index.js';

// Tool-catalog Zod schemas.
export * from '../../schemas/tool-catalog.js';

// A channel template's vocabulary, which the contract-api's granular CRUD judges a template against.
export { CHANNEL_TEMPLATE_CATEGORIES } from '../../schemas/channels.js';

// Intent-foundation Zod schemas + value helpers.
export { ActorTypeSchema, ChannelNameSchema, KebabSlugSchema, KEBAB_SLUG_PATTERN, RESERVED_CHANNEL_NAMES, IntentStatusSchema, ActorContextSchema, IntentSourceSchema, QueryOperatorSchema, PaginationSchema, BaseIntentSchema, ValidationErrorSchema, ValidationResultSchema, createTimestamp } from '../../schemas/intent-foundation.js';
