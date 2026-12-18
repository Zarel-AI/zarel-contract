// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Schema-engine domain types barrel
 *
 * Re-exports all domain types organized by concern.
 */

// Locale-aware content types (re-exported here for authoring/schemas barrel)
export * from './localized-content.js';

export * from './permission.js';
export * from './record.js';
export * from './schema.js';
export * from './binding.js';
export * from './authorization.js';
export * from './authorization-conditions.js';
export * from './tool-catalog.js';
export * from './treatment-behavior.js';
export * from './actions-and-process-model.js';
export * from './topic.js';
export * from './payments.js';
export * from './tenant-contract.js';
export * from './flow.js';
// The event names a webhook subscription may name (FR-019).
export * from './emittable-events.js';
// The approval-request status vocabulary, and what each member means to a waiter.
export * from './approval-request.js';
// A contract publication's approval: its statuses and how each section was approved.
export * from './publication.js';
export * from './import.js';
export * from './treatment.js';
export * from './llm-service.js';

// Operating agents in production (trace, diff, replay, dry-run)
export * from './trace.js';
// Audit log read surface
export * from './audit.js';
// End-user verifiable receipts (normalized over the 3 audit signals)
export * from './receipt.js';
export * from './receipt-normalize.js';
export * from './bundle.js';
export * from './capability-bundle.js';
export * from './dry-run.js';
export * from './trust-keys.js';
