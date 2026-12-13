// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Evidence bundle domain types
 *
 * In-memory shapes for the signed evidence bundle and its embedded artefacts.
 * The `.tar.gz` archive layout itself is third-party-stable.
 */

import { z } from 'zod';
import { TraceStageSchema } from './trace.js';

// ============================================================================
// REPLAY ATTESTATION
// ============================================================================

export const ReplayAttestationOutcomeSchema = z.enum([
    'deterministic_match',
    'divergent',
    'best_effort_legacy',
    'spec_not_fully_recoverable',
]);

export const ReplayStageResultSchema = z.object({
    stage: TraceStageSchema,
    result: z.enum(['match', 'divergent', 'unknown', 'skipped']),
    cause: z.string().nullable().optional(),
});

// ============================================================================
// REPLAY RESULT (internal — output of SpecReplayer.replay)
// ============================================================================

export const ReplayResultStageSchema = z.object({
    stage: TraceStageSchema,
    original_outcome: z.enum(['pass', 'fail', 'skipped', 'unknown']),
    replayed_outcome: z.enum(['pass', 'fail', 'skipped', 'unknown']),
    match: z.boolean(),
    cause: z.string().nullable(),
});

// ============================================================================
// ENTITY STATE SNAPSHOT
// ============================================================================

export const EntityStateRecordSchema = z.object({
    entity: z.string(),
    record_id: z.string(),
    state: z.record(z.string(), z.unknown()),
});
