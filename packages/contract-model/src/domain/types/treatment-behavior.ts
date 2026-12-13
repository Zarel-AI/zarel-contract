// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Assistant configuration types
 */

import type { TopicScopeDeclaration } from './topic.js';

// ============================================================================
// ASSISTANT CONFIG TYPES
// ============================================================================

export interface DriftDetectionConfig {
    readonly max_turns_without_domain_action: number;
}

export interface TreatmentBehavior {
    readonly persona?: string;
    instructions?: string[];
    topic_scope?: TopicScopeDeclaration;
    drift_detection?: DriftDetectionConfig;
}
