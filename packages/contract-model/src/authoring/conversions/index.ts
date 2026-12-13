// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/contract-model/authoring/conversions
 *
 * YAML ↔ TenantContract / JSON ↔ TenantContract serialization, snapshot
 * extractors. Used by authoring pipelines (snapshot/publish/replay).
 *
 * Authorized consumer profile: runtime-api / contract-api authoring routes, governance
 * spec-replayer, tenant-context contract loader.
 *
 * Boundary enforced by:
 *   - `lint-projection-closure`'s `authoringImport` rule
 */

// Serializer suite.
export { EntitySerializer } from '../../serializer.js';
export type { AgentSurfaceConfig, FlowSections } from '../../serializer.js';
export * from '../../serializer-diff.js';
export * from '../../serializer-extractors.js';
export * from '../../serializer-roles.js';
export * from '../../serializer-yaml-import.js';
