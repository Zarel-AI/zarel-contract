// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Topic Gate types
 *
 * Declared in assistant.topic_scope and embeddings on the tenant contract.
 * Consumed at request time by TopicGateService (cognitive-engine) to decide
 * whether a user message is on-topic before the orchestrator pipeline runs.
 */

export type TopicScopeStrategy =
    | 'auto_derived'
    | 'embedding_similarity'
    | 'llm_classifier'
    | 'off';

/**
 * A single hard-refusal category. Structural identity only — its
 * classifier `description` and deterministic `control_message` live in the
 * i18n semantic plane as a `topic_refusal` element.
 */
export interface HardRefusalCategory {
    readonly name: string;
}

/**
 * Hard-refusal tier — an absolute, fail-closed, bias-to-refuse
 * tier layered on the soft topic gate. A single global `confidence_threshold`
 * (schema-bounded to `0 <= x <= 0.7`) plus a non-empty list of category slugs.
 * No per-category response mode, failure policy, or threshold in V1.
 */
export interface HardRefusalsDeclaration {
    readonly confidence_threshold: number;
    readonly categories: readonly HardRefusalCategory[];
}

/**
 * Tenant-declared topic scope. Optional. When absent, the topic gate does
 * not run. When present with no strategy, `auto_derived` applies.
 */
export interface TopicScopeDeclaration {
    readonly strategy?: TopicScopeStrategy;
    readonly description?: string;
    readonly confidence_threshold?: number;
    readonly off_topic_instruction?: string;
    readonly hard_refusals?: HardRefusalsDeclaration;
    /**
     * Which `embeddings.services[]` entry this gate embeds with. Required
     * when `strategy` is `embedding_similarity`, and resolved against the declared
     * catalog at import rather than at the first turn.
     */
    readonly embedding_service?: string;
}

/**
 * One declared embedding service.
 *
 * Was a tenant-row singleton `{provider, model}` whose credential keyed to
 * nothing. It gains identity because the secret REQUIRES a declaration to point
 * at — not as anticipated flexibility.
 */
export interface EmbeddingServiceDeclaration {
    readonly name: string;
    readonly provider: 'anthropic' | 'bedrock' | 'gemini' | 'local' | 'openai'; // @gen:embedding-providers
    readonly model: string;
}

/**
 * Embedding provider catalog. Required only when a tenant uses
 * `strategy: embedding_similarity`. Structurally symmetric with `llm.services[]`.
 */
export interface EmbeddingsConfig {
    readonly services: readonly EmbeddingServiceDeclaration[];
}

/**
 * Auto-derived topic signature, synthesized when the contract is loaded from entity
 * semantic_triggers, entity labels, and every locale's entity aliases
 * (`entities.<name>.aliases` in the i18n sidecars). Invalidated with the rest of the tenant cache.
 */
export interface TopicSignature {
    readonly keywords: readonly string[];
    readonly alias_terms: readonly string[];
    readonly entity_labels: readonly string[];
    readonly computed_at: string;
    readonly signature_version: 1;
}
