// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * LLM Service Catalog domain types.
 *
 * The catalog declares the LLM endpoints a tenant exposes. Each item is
 * addressable by a stable `name`, carries a provider/model pair, an integer
 * priority used for default-selection ranking (lower = higher preference),
 * and OPTIONAL per-service overrides for `temperature` / `max_tokens` /
 * `confidence_threshold` that fall back to the global defaults at
 * `llm.{temperature,max_tokens,confidence_threshold}`
 * (precedence: per-service → global → adapter default).
 *
 * Credentials are NOT part of this type — they live in the encrypted
 * operational table `runtime.secrets` under `kind = 'llm_service'`, accessed
 * only through `SecretRepository`.
 */

import type { Producer } from '../provenance/producer-rule.js';

/**
 * Stable, snake/dash-cased identifier for an LLM service. Matches DB CHECK
 * `name ~ '^[a-z][a-z0-9_-]*$'`.
 */
export type LlmServiceName = string;

/** An LLM provider's id: a slug the contract names and a publish judges against the installed registry. */
export type LlmProviderFamily = string;

/**
 * Closed action enum for `authorization.{contract|runtime}.llm_services[]`
 * policies.
 *
 * - `use`: authorises opening sessions and dispatching POST /conversation turns
 *   through the service in that scope.
 *
 * The former per-service `manage_credential` action was retired:
 * credential management is now the tenant-wide `manage_credentials` runtime
 * system action (see `RuntimeSystemAction`).
 */
export type LlmServicePolicyAction = 'use';

/**
 * Conversation session scope. Immutable after session creation. `mixed`
 * is explicitly NOT a valid value in v1; future spec may extend.
 */
export type ConversationScope = 'runtime' | 'contract';

/**
 * What a service may spend in a UTC calendar window, declared by its owner (`llm.services[].caps`). A limit the
 * product sets for the service (outside the contract) clamps it; at the applied cap the turn moves to the next
 * service, as it does on an outage (spec 20261209-183323).
 */
export interface LlmServiceCap {
    readonly measure: 'tokens';
    readonly window: 'day' | 'month';
    readonly max: number;
}

/**
 * One row in `contract."llm/services"` (and one item in `llm.services[]` after YAML round-trip). It names a provider and
 * a model, and its credential is its producer's: the tenant's, or the parent's for a service the parent lends.
 */
export interface LlmService {
    readonly name: LlmServiceName;
    readonly provider: LlmProviderFamily;
    readonly model: string;
    readonly priority: number;
    /** Per-service override; null falls back to global, then adapter default. */
    readonly temperature?: number | null;
    /** Per-service override; null falls back to global, then adapter default. */
    readonly max_tokens?: number | null;
    /**
     * Per-service override of the intent-confidence floor; null falls back to
     * global, then to the single named default. Per-service because score
     * distributions differ by model — the same reason `temperature` is.
     */
    readonly confidence_threshold?: number | null;
    /** At most one cap per window; none = the owner declares no cap. */
    readonly caps?: readonly LlmServiceCap[];
    /** YAML declaration order, used as tie-breaker on equal `priority`. */
    readonly position?: number;
    /**
     * Who produced the service, stated by the loader from its row and never by a document: the tenant's own, or one
     * its parent lends (`parent`). The producer rule decides what follows from it (spec 20261216-200929-contract-provenance).
     */
    readonly producer?: Producer;
}
