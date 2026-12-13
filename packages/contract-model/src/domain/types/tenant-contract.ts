// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Tenant Contract domain types
 *
 * The TenantContract is the single in-memory representation of a tenant's
 * complete schema: entities, fields, policies, roles, actions,
 * and tenant-level configuration.
 *
 * All consumers (permission checks, record validation, tool catalog generation,
 * LLM prompt building) read from TenantContract — no independent caches.
 */

import type { ActionDefinitionRuntime } from '../type-modules/actions-and-process-model-runtime.js';
import type { ChannelDeclaration } from '../../schemas/channels.js';
import type { McpServerDeclarationRuntime } from '../type-modules/mcp-server.js';
import type { AuthorizationConfig } from './authorization.js';
import type { FlowDefinition, FlowCapabilityDefinition, SchemaDeclaration, FlowConstraintDefinition, EventRule } from './flow.js';
import type { ToolHints } from './actions-and-process-model.js';
import type { Treatment, Profile, Rails } from './treatment.js';
import type { RoleRecord, PolicyAction } from './permission.js';
import type { FieldRecord, PolicyRecord, Check } from './schema.js';
import type { SortSpec } from './record.js';
import type { EmbeddingsConfig, TopicSignature } from './topic.js';
import type { PaymentsConfig } from './payments.js';
import type { LlmService } from './llm-service.js';
import type { LocalizedContent } from './localized-content.js';

// ============================================================================
// LLM CONFIG (multi-service catalog)
// ============================================================================

/**
 * Tenant-level LLM configuration. Earlier versions carried `provider` and
 * `model` as scalars; those are removed in favour of `services[]`.
 *
 * `confidence_threshold` is a GLOBAL default that falls through when a service
 * item omits its own override (precedence: per-service → global → single named default).
 * A service declares its own `temperature` / `max_tokens`; there is no global one.
 *
 * `confidence_threshold` is the floor a compiled intent's self-reported score
 * must clear before the runtime acts on it, rather than asking for
 * clarification. It is the same kind of quantity as a service's own tunables,
 * resolved the same way, and a flow's
 * `trigger.confidence_threshold` layers on top, making
 * the full chain flow → per-service → global → the single named default.
 *
 * It is a DEFAULT, not a clamp, so it lives here and not in code — the
 * distinction drawn with `HARD_REFUSAL_THRESHOLD_CEILING`, which is a
 * fail-CLOSED ceiling a tenant must not be able to raise. This floor is not a
 * regulatory boundary, so `0` ("never refuse on confidence") is a legitimate
 * declaration and is deliberately not clamped.
 */
export interface ContractLLMConfig {
    readonly services: ReadonlyArray<LlmService>;
    readonly confidence_threshold?: number;
}

// ============================================================================
// TENANT CONTRACT
// ============================================================================

/**
 * A single channel within a LOADED tenant contract.
 *
 * The authoring shape is `ChannelDeclaration` — what a document may say. This is what a
 * loaded contract HOLDS, which is strictly more: the write seam resolves the transport's
 * physics against the descriptor registry and stores them, so the turn can read them
 * without the runtime plane ever holding a descriptor.
 *
 * The distinction is the same one `ContractEntity.is_system` documents beside it, and its
 * ABSENCE was the defect: channels reused the authoring type as their loaded type, so
 * there was nowhere to put a resolved fact — which is why `enforce_email_envelope` had
 * nothing to key on and `ChannelFacts.deliveryClass` was pinned absent. Widening the
 * authoring schema instead would have made a physical fact about a transport authorable
 * by the tenant, which it cannot honestly state.
 */
export interface ContractChannel extends ChannelDeclaration {
    /**
     * The transport descriptor's `delivery_constraint_class`, RESOLVED at write time.
     *
     * Optional on the TYPE and NOT NULL in the column, deliberately: a contributed
     * declaration is code read at assembly and its bundle states it, a loaded row always
     * carries it, and the only shapes without one are test fixtures. Making it required
     * here would be enforced by the compiler on the two real producers and by nothing at
     * all on the `as TenantContract` casts, so the guarantee is asserted where it is
     * real — `contributed-physics-match-the-descriptor` and the loader's own gate.
     */
    readonly delivery_class?: 'none' | 'windowed_template' | 'deliverability';
}

/**
 * A single entity within a tenant contract, including its fields and policies.
 */
export interface ContractEntity {
    readonly name: string;
    /**
     * Whose declaration this is. `true` for a capability
     * contribution, `false` for the tenant's own.
     *
     * On the loaded side it is the row's column, and the loader already selects only
     * `is_system: false`, so it is a constant there by construction rather than by
     * assertion. On the contributed side the capability BUNDLE carries it, which is
     * what keeps composition a pass-by-REFERENCE union: stamping provenance during
     * the merge would construct a new declaration object and turn that union's gate red —
     * and truthfully, since object construction is the signature of the per-field
     * resolution an override needs and this model has no override.
     *
     * NOT authorable. This is the LOADED shape (`created_at`/`updated_at` live here
     * too); the tenant's YAML is parsed into the authoring zod schemas and reaches
     * storage through `ContractEntityImporter`, so no document can set it.
     */
    readonly is_system: boolean;
    // i18n replaces label/description
    readonly i18n: LocalizedContent;
    readonly display_field?: string; // entity primary label field (defaults to first `unique` field)
    readonly semantic_triggers?: string[];
    readonly tool_hints?: ToolHints;
    readonly is_active: boolean;
    readonly created_at?: Date;
    readonly updated_at?: Date;
    readonly fields: ReadonlyArray<FieldRecord>;
    readonly policies: ReadonlyArray<PolicyRecord>;
    /**
     * Entity-level write-time verdicts, carried by the ASSEMBLED contract.
     *
     * Absent here until 2026-08-03, which made the composed contract structurally
     * unable to express a write-time guard: `checks` lived only on `EntityWithDetails`,
     * the shape a repository builds from a DB row. That was invisible while every
     * declaration had a row — the write path read the row and got the checks. It stops
     * being invisible with the capability layer: a contributed entity's
     * row is a NAME and a discriminator, its content lives in the bundle, so a guard the
     * contract cannot carry is a guard that does not run.
     */
    readonly checks?: ReadonlyArray<Check>;
    /** List order when the caller names none. Carried here for the reason `checks` is. */
    readonly default_sort?: ReadonlyArray<SortSpec>;
    /** ADR-0153 D2: this entity's records are data subjects. Carried here for the reason `checks` is. */
    readonly data_subject?: boolean;
    /** ADR-0153 D2: the required reference binding a record of this entity to its data subject. */
    readonly subject_field?: string;
    /** ADR-0152 D6: this entity mirrors an external system, and only the sync door writes it. */
    readonly sync?: { readonly key: string; readonly source: string };
    /** The tenant's data file owns this entity's rows, and a restore writes them to it. */
    readonly seed_owned?: boolean;
}

/**
 * Per-tenant Desk-shell branding — UI-only tenant
 * identity carried as opaque declarative data (peer of `tenant_label`). The
 * display name is NOT here; it reuses the localized `tenant_i18n`.
 */
export interface TenantBranding {
    readonly logo_url?: string;
    readonly accent_color?: string;
    /** Where the tenant's terms of service are, linked from its registration page. */
    readonly terms_url?: string;
    /** Where the tenant's privacy policy is, linked from its registration page. */
    readonly privacy_url?: string;
}

/**
 * One per-role conversation-turn cap. The role is a VALUE (`role:`),
 * never a map key. An absent cap field = unlimited for that window. A principal's
 * effective cap is the MAX over its roles (most-permissive), so a role absent
 * here is unlimited and wins — unless an entry is `hard`, whose caps bind every actor
 * holding the role whatever else it holds. A plan's ceiling may lower any of it at resolution
 * (`quota-resolution.ts`).
 * Structurally mirrors `QuotasConfigSchema`.
 */
export interface QuotaEntry {
    readonly role: string;
    /**
     * Narrows the cap to ONE channel. Absent = the role's cap
     * wherever it acts — and since every turn names a channel, "wherever" is the
     * honest reading of absence, not a special case.
     *
     * It exists for `public`: a real role that needs different caps per channel is
     * expressed by declaring a role per channel and granting each `use` on its own,
     * which the elevation clamp already resolves. `public` is a pseudo-role that can
     * hold no grant and that the clamp preserves unconditionally, so it is the one
     * principal whose cap cannot be differentiated by composing roles.
     */
    readonly channel?: string;
    /**
     * This entry's turn and token caps are CEILINGS: they bind every actor holding the role,
     * whatever other role it holds, and a metering fault on them refuses rather than admits.
     * `soft` (the default) is the MAX-of-roles reading.
     */
    readonly enforcement?: 'soft' | 'hard';
    /**
     * The turn and token caps of the role, one entry per (measure, scope, window) it bounds.
     * Absent is unlimited for a named principal; the rest of the semantics is `quota-resolution`'s.
     */
    readonly caps?: ReadonlyArray<ConversationCap>;
    /**
     * How many actions may execute between two human turns. `1` is what the
     * retired `planning_mode: disabled` meant: the assistant does not chain.
     */
    readonly max_chained_actions_per_turn?: number;
    /** The bounds ONE composite write is fenced by, per role. */
    readonly composite_write?: CompositeWrite;
}

/**
 * What a cap counts: a conversation turn, the raw tokens (prompt + completion) a turn spends, or the messages a
 * reaction's `message` effect sends as the entry's role on its channel.
 */
export type CapMeasure = 'turns' | 'tokens' | 'messages';
/** Whose consumption it bounds: each individual principal of the role, or the role's aggregate. */
export type CapScope = 'user' | 'total';
/** The window it is counted in: the session, a UTC day, or a UTC calendar month. */
export type CapWindow = 'session' | 'day' | 'month';

/** One bound on the conversation: at most `max` of `measure` per `scope` in `window`. */
export interface ConversationCap {
    readonly measure: CapMeasure;
    readonly scope: CapScope;
    readonly window: CapWindow;
    readonly max: number;
}

/** The bounds one composite write is fenced by. */
export interface CompositeWrite {
    readonly max_depth?: number;
    readonly max_records?: number;
    readonly max_duration_ms?: number;
}

/**
 * The complete tenant contract — single source of truth for all schema data.
 *
 * Loaded by TenantContractLoader, cached by TenantContractCache.
 * Source-of-truth for the per-projection types the runtime exposes.
 */
/** A declared schedule (`schedules:`): `timezone` absent ⇒ the contract's `timezone:` root. */
export interface ContractSchedule {
    readonly name: string;
    readonly cron: string;
    readonly timezone?: string;
}

export interface TenantContract {
    readonly tenant_name: string;
    // tenant_label is a derived field — kept on the contract as a
    // canonical-locale convenience (resolved from tenant_i18n at load time)
    // because many downstream consumers want a flat label without resolving
    // per-request. Locale-aware resolution happens at projection time using
    // tenant_i18n directly.
    readonly tenant_label?: string;
    readonly tenant_i18n: LocalizedContent;
    readonly tenant_domain?: string;
    // Per-tenant Desk-shell branding (logo + accent color).
    readonly tenant_branding?: TenantBranding;
    readonly spec_version?: string;
    readonly contract_version: number;
    // The version: the SHA-256 of the rules this contract applies, set by the runtime's loader.
    // Absent on a contract nothing loaded (a parsed document, a test fixture): such a contract
    // has no version, and a projection that must cite one refuses rather than invent it.
    readonly version_hash?: string;
    // The LLM ENGINE (provider/model catalog). The
    // conversation treatment is no longer nested here — see `treatment` below.
    readonly llm?: ContractLLMConfig;
    // The baseline conversation TREATMENT (behaviour
    // + presentation). `profiles` are its named overrides — a channel picks one by
    // name and the runtime resolves baseline ⊕ profile — and `rails` is the
    // NON-overridable half, applied to the merged result.
    //
    // This projection stays FLAT (`treatment` / `profiles` / `rails` as siblings)
    // rather than mirroring the authored nesting: it is the runtime read model,
    // and the resolver reads the three independently. The authored document is
    // where the containment matters, and it is expressed there.
    readonly treatment?: Treatment;
    readonly profiles?: ReadonlyArray<Profile>;
    readonly rails?: Rails;
    // A tenant singleton serving the DATA MODEL — zoneless `datetime`
    // values resolve against it. Never profile-overridable, unlike `locale`.
    readonly timezone?: string;
    // How the tenant's people recover access: the recovery method kinds it offers.
    readonly identity?: { readonly recovery?: { readonly methods: ReadonlyArray<'email'> } };
    // Tenant-declared communication surfaces; each picks a profile.
    readonly channels?: ReadonlyArray<ContractChannel>;
    readonly authorization?: AuthorizationConfig;
    readonly entities: ReadonlyArray<ContractEntity>;
    readonly roles: ReadonlyArray<RoleRecord>;
    readonly actions: ReadonlyArray<ActionDefinitionRuntime>;
    // Flow Execution Model
    readonly flows?: ReadonlyArray<FlowDefinition>;
    readonly capabilities?: ReadonlyArray<FlowCapabilityDefinition>;
    readonly schemas?: ReadonlyArray<SchemaDeclaration>;
    readonly constraints?: ReadonlyArray<FlowConstraintDefinition>;
    // Unified event-condition-action rules (supersedes the earlier hooks)
    readonly events?: {
        readonly rules?: ReadonlyArray<EventRule>;
    };
    // Named cadences `system.event` rules react to as `schedule.fired`.
    readonly schedules?: ReadonlyArray<ContractSchedule>;
    // Pre-LLM Topic Gate
    readonly embeddings?: EmbeddingsConfig;
    // The tenant's payment provider accounts, so the version covers them.
    readonly payments?: PaymentsConfig;
    readonly topic_signature?: TopicSignature;
    // Hard-refusal semantic content (load-time i18n overlay), keyed by
    // category element_name (a slug or the reserved 'hard_fallback'). Resolved
    // per-locale at projection time by buildTopicGateProjection.
    readonly topic_refusal_i18n?: Readonly<Record<string, LocalizedContent>>;
    // LLM services' labels (load-time i18n overlay), keyed by service name, holding only
    // the services the semantic plane labels. Resolved per-locale at projection time by
    // buildLlmServiceCatalogProjection; absent when the contract labels none.
    readonly llm_service_i18n?: Readonly<Record<string, LocalizedContent>>;
    // External MCP server declarations (flattened from mcp_servers)
    readonly mcp_servers?: ReadonlyArray<McpServerDeclarationRuntime>;
    // The `quotas` root: per-role consumable caps.
    readonly quotas?: ReadonlyArray<QuotaEntry>;
}

/**
 * The version a contract was loaded as. Thrown, never derived: a second way to hash a
 * contract is how three disagreeing "spec hashes" came to exist.
 */
export function versionHashOf(contract: Pick<TenantContract, 'tenant_name' | 'version_hash'>): string {
    if (contract.version_hash === undefined) {
        throw new Error(`The contract of '${contract.tenant_name}' carries no version: it was not produced by the loader.`);
    }
    return contract.version_hash;
}

// ============================================================================
// USER CONTRACT VIEW
// ============================================================================

/**
 * A single action that the user is permitted to perform on an entity.
 */
export interface UserVisibleContractAction {
    readonly action: PolicyAction;
    readonly owned_only: boolean;
    readonly restricted_fields?: string[];
}

/**
 * An entity filtered to what a specific user can see/do.
 */
export interface UserVisibleContractEntity {
    readonly name: string;
    readonly label?: string;
    readonly description?: string;
    readonly actions: ReadonlyArray<UserVisibleContractAction>;
    readonly fields: ReadonlyArray<FieldRecord>;
    readonly policies: ReadonlyArray<PolicyRecord>;
    readonly tool_hints?: ToolHints;
}

/**
 * A user-scoped projection of a TenantContract.
 * Produced by projectContractForUser() — stateless, no caching.
 */
export interface UserContractView {
    readonly tenant_name: string;
    readonly user_name: string;
    readonly roles: ReadonlyArray<string>;
    readonly entities: ReadonlyArray<UserVisibleContractEntity>;
}
