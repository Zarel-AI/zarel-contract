// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Compilation domain types
 */

import type { ChannelName, Audience, Modality } from '../types/treatment.js';
import type { FieldBinding } from '../types/binding.js';
import type { Check } from '../types/schema.js';
// Single canonical TreatmentBehavior (was duplicated
// here and in domain/types/assistant.ts; the legacy duplicate caused covariance
// errors where call sites projected one to the other).
import type {
    TreatmentBehavior as CanonicalAssistantConfig,
} from '../types/treatment-behavior.js';
// Scope is required on CompilationContext.
import type { ConversationScope } from '../types/llm-service.js';
export type { ConversationScope };
import type { ContractSectionName } from '../types/authorization.js';
import type { RecordOperationGrant } from '../types/permission.js';
import type { UserVisibleTransitionTool } from '../types/tool-catalog.js';
import type { ConfirmationToken } from '../confirmation.js';
import type { TurnModelForm } from './response.js';
import type { McpServerDeclarationRuntime } from './mcp-server.js';
import type { ConversationTurnIngress } from './conversation-session.js';
import type { TurnFailoverRecord } from './conversation.js';

/**
 * Contract-scope management operation
 * descriptor. The actual catalog lives in
 * `cognitive-engine/src/service/management-op-catalog.ts`; this is the
 * shape consumed by the prompt builder.
 */
export interface ManagementOpDescriptor {
    readonly name: string;
    readonly section: string;
    readonly action: 'read' | 'update';
    readonly summary: string;
}

export interface PolicyDefinition {
    role: string;
    action: 'create' | 'read' | 'update' | 'delete' | 'list';
    fields?: string[];
}

export interface RoleDefinition {
    name: string;
    label?: string;
    description?: string;
}

export interface StateMachineTransition {
    from: string;
    to: string;
    /**
     * When true, the runtime rejects firing this transition without a non-empty
     * trimmed reason.
     * Optional, default false. Strictly additive — older contracts unaffected.
     */
    requires_reason?: boolean;
}

export interface EntityDefinition {
    name: string;
    label?: string;
    description?: string;
    /**
     * What a person may call the entity besides its label: the aliases of the reader's locale, then
     * the canonical locale's, without repeats (`entities.<name>.aliases` in the i18n sidecars).
     */
    aliases?: readonly string[];
    /** The field that labels a record of this entity, when the contract declares one. */
    display_field?: string;
    fields: FieldDefinition[];
    policies?: PolicyDefinition[];
    semantic_triggers?: string[];
    tool_hints?: {
        when_to_use?: string;
        when_not_to_use?: string;
        prerequisites?: string;
    };
}

/**
 * The rules an entity of the contract declares, as a contract-scope turn is briefed with them:
 * its checks (guards and window limits) and the guarded transitions of its fields. Read from the
 * contract as the person editing it may read it — never from the entity catalog, which also briefs
 * the runtime plane's model, nor from the enforcement view. Without them a change to an existing
 * rule ("lower the withdrawal cap from 700 to 500") could not be recognised as a value of each
 * record, and the model asked instead.
 */
export interface ContractEntityRules {
    readonly entity_name: string;
    readonly checks: ReadonlyArray<Check>;
}

export interface FieldDefinition {
    /** On a reference: the target's field that labels it here, when this reference overrides the entity's. */
    display_field?: string;
    name: string;
    label?: string;
    description?: string;
    type: string;
    required?: boolean;
    config?: Readonly<Record<string, unknown>>;
    options?: string[];
    default?: unknown;
    references?: string; // Target entity name for reference/reference[] types
    compute?: { expression: string; strategy: 'write' | 'read'; cache: boolean };
    binding?: FieldBinding; // How the value is authoritatively controlled — `bind` is server-filled
    transitions?: StateMachineTransition[]; // Field-level state transitions (any field type)
}

export type TreatmentBehavior = CanonicalAssistantConfig;

/**
 * Provenance trust-tag on a conversation turn.
 * Absent `origin` ⇒ trusted (user-typed / assistant / system prose). Set only
 * by a history-append path that introduces tool-derived (untrusted) content.
 */
export interface TurnOrigin {
    readonly kind: 'tool_result';
    /** The tool/entity/intent the content was retrieved from, e.g. `tickets.read`. */
    readonly source: string;
}

export interface ConversationTurn {
    role: 'user' | 'assistant' | 'system';
    content: string;
    /** What the model reads of this turn, kept beside the reply. Only `composeModelHistory` reads it. */
    model_form?: TurnModelForm;
    timestamp: string;
    intent_id?: string;
    // Per-turn total token cost, stamped on the assistant turn so it
    // is persisted to runtime."conversation/turns".total_tokens by the session store.
    total_tokens?: number;
    /**
     * A user turn's inbound channel crossing. Transient: the session's turn write records it as
     * `channel.ingress` in the transaction that inserts the turn, and it is never stored on the turn.
     */
    ingress?: ConversationTurnIngress;
    /**
     * Provenance marking. When `kind === 'tool_result'`,
     * the history composer wraps this turn's content via the
     * runtime's provenance primitive before it reaches the LLM.
     * Absent ⇒ rendered bare.
     */
    origin?: TurnOrigin;
    /** Structured intent metadata appended to assistant turns for context continuity */
    metadata?: {
        intent_type?: string;
        entity_name?: string;
        /** Persisted interaction context for replay safety */
        interaction_context?: {
            channel_name: ChannelName;
            audience: Audience;
            modality: Modality;
            renderer_name?: string;
        };
        /** What a provider outage did to this turn: absent for a turn no outage touched. */
        llm_failover?: TurnFailoverRecord;
    };
    // Per-turn dispatch decision.
    // Different turns in the same session may resolve to different services
    // (per-turn override). When unset, the persistence layer falls back to
    // the session-level pin.
    scope?: ConversationScope;
    llm_service_name?: string;
}

export interface PendingPrerequisiteContext {
    blocked_intent_type: string;
    blocked_entity_name?: string;
    prerequisite_entity_name: string;
    /** The hold that keeps the blocked write; absent when no write could be kept. */
    hold_id?: string;
    prerequisite_completed?: boolean;
}

export interface PendingConfirmationContext {
    /**
     * Server-minted id of this challenge, addressed by the client's decision. Minted anew
     * at every stash, so a re-challenge invalidates a decision on the old one.
     */
    id?: string;
    /** The short code a text channel replies with, matched before the model runs. */
    code?: string;
    intent_type: string;
    payload: Record<string, unknown>;
    prompt?: string;
    /**
     * The floor-issued self-confirmation token, stashed
     * server-side on the awaiting turn and re-injected into the confirming turn's
     * dispatch (via ExecutionContext) so the floor consumes it. The user never
     * sees or handles it.
     */
    confirmation_token?: ConfirmationToken;
    /** ISO expiry of {@link confirmation_token}. */
    expires_at?: string;
    /**
     * The version of the contract the challenge was raised under, which {@link confirmation_token}
     * binds. The decision's record cites it; a stash without it cannot be decided.
     */
    policy_version?: string;
    /**
     * Confirmation-in-flow: set when this pending confirmation belongs
     * to a FLOW paused on a confirmation step (the name of that flow). Its presence is the
     * flow-scope discriminator: the bound token is NOT forwarded to a standalone dispatch (the
     * post stage resumes the paused flow with it instead), and the pending PERSISTS across
     * non-affirming turns. `intent_type` carries the paused governed action (e.g. `suspend_environment`)
     * — the advertised intent the assistant re-emits to affirm — used to match the resume.
     */
    flow_name?: string;
    /**
     * The paused flow's STEP this challenge is for — present exactly when {@link flow_name} is. A
     * resume that completes this step carried the decision out, whatever the run did after it
     * (paused on a later confirmation, or failed on a later step); one that did not, did not.
     */
    flow_step?: string;
    /**
     * The GUARDS that paused the write — check names, and/or encoded transitions
     * `<field>__<from>__<to>`. Plural because one write can fire
     * several at once and the consent token binds the whole set. Distinct from
     * `intent_type`, which is the governed ACTION: affirmation matches the action, while
     * the guards are what explain WHY the flow paused. Conflating them is what left a
     * paused flow unresumable — a guard name never matches a re-emitted intent.
     * Display/evidence only; never matched against.
     */
    guard_names?: readonly string[];
    /**
     * The RECORD the paused write targets (its `id`, stringified), which the decision's record
     * cites. Absent when the paused write addresses no prior record (a create). Nothing matches it:
     * now only the actor's decision on the challenge affirms, and a same-flow re-trigger is
     * judged against the paused run itself (`reTriggerNamesPausedRun`), whose inputs no stash
     * carries.
     */
    record_id?: string;
}

export interface CompilationContext {
    tenant_name: string;
    tenant_label?: string;
    actor: import('../../schemas/intent.js').ActorContext;
    /**
     * Conversation session scope. REQUIRED — the
     * builder throws `InvalidScopeError` rather than defaulting to a value.
     * `runtime` populates `available_entities/actions/flows/...`;
     * `contract` populates `available_management_ops`.
     */
    scope: ConversationScope;
    session_id?: string;
    /**
     * The whole transcript the model reads, in order, INCLUDING the inbound turn as its last user
     * turn: a provider client renders this and nothing after it. A caller with no session
     * (a flow's `llm` step) passes a one-turn history holding its input.
     */
    session_history: ConversationTurn[];
    available_entities: EntityDefinition[];
    /**
     * What this actor may do with records, resolved by the ONE authorization predicate
     * (`resolveAccessScope`) — the same one the write floor asks. Replaced
     * `available_capabilities: string[]`, which carried `<entity>:<action>[:owner]` strings
     * from a derivation that ignored policy `conditions` and depended on entity declaration
     * order, and which three prompt builders each re-parsed by hand.
     */
    available_record_operations: ReadonlyArray<RecordOperationGrant>;
    available_roles?: RoleDefinition[];
    /**
     * Contract-scope management ops.
     * `[]` when scope === 'runtime'; populated when scope === 'contract'.
     */
    available_management_ops: ReadonlyArray<ManagementOpDescriptor>;
    /**
     * The entities the contract declares, as the thing a contract-scope turn EDITS — never a
     * target of a record intent, which is what `available_entities` lists and the contract plane
     * withholds (QI-004). `[]` in runtime scope, and in contract scope for an actor who may not
     * read the `entities` section. Without it the model wrote rules over a contract it was told
     * had no entities, and asked which entity records a withdrawal instead of staging one.
     */
    contract_entities: ReadonlyArray<EntityDefinition>;
    /**
     * The rules each entity of {@link contract_entities} declares, under the same read: `[]` in
     * runtime scope and for an actor who may not read the `entities` section.
     */
    contract_entity_rules: ReadonlyArray<ContractEntityRules>;
    yaml_contract?: string;
    assistant?: TreatmentBehavior;
    // Action envelope context.
    // `provenance: 'external'` marks entries synthesised from
    // `mcp_servers` so the prompt builder can tag them inline.
    // `intent_type` is the literal intent string the LLM should
    // emit for this action: `action.<name>` for native, `external.<ns>.<tool>`
    // for external. Renderer prints it verbatim so the LLM never has to infer.
    available_actions?: Array<{
        name: string;
        summary: string;
        detail?: string;
        provenance?: 'external';
        intent_type?: string;
    }>;
    // Set of `<entity>.<verb>` keys covered by an action.
    action_covered_pairs?: ReadonlySet<string>;
    // External MCP server declarations for the current tenant.
    external_servers?: ReadonlyArray<McpServerDeclarationRuntime>;
    // Authenticated user's profile record from the 'users' entity
    /** The person has a profile, whatever of it the model may see. */
    has_profile?: boolean;
    /** The profile as the model may see it: only `profileTheModelMaySee` writes it. */
    user_profile?: Record<string, unknown>;
    // Deterministic carry-over for blocked actions that require a prerequisite entity first
    pending_prerequisite?: PendingPrerequisiteContext;
    // Conversation carry-over for clarification/confirmation of a previously proposed action
    pending_confirmation?: PendingConfirmationContext;
    // Available conversational flows for LLM intent classification
    available_flows?: ReadonlyArray<{
        name: string;
        description?: string;
        intent: string;
        confidence_threshold?: number;
        // Conversational param-passing: the flow's declared `trigger.inputs`, which
        // the prompt advertises so the assistant extracts them into the trigger payload.
        // The builder has always carried them; leaving them off this type meant they
        // survived only structurally, so a refactor could drop them with no compiler error.
        // Each is a declaration in the field vocabulary, so the prompt states its type.
        inputs?: ReadonlyArray<{
            name: string;
            description?: string;
            required?: boolean;
            type: string;
            options?: ReadonlyArray<string>;
            constraints?: Readonly<Record<string, unknown>>;
        }>;
    }>;
    // Current monotonic turn number, forwarded into ExecutionContext for action correlation
    turn_number?: number;
    // User-projected state-machine tools for the prompt builder.
    available_transitions?: ReadonlyArray<UserVisibleTransitionTool>;
    // Contract sections on which the actor holds `update`
    // authority (the `admin_sections` derivation). The prompt builder derives
    // management-intent visibility from this — no privilege short-circuit.
    manageable_sections?: ReadonlyArray<ContractSectionName>;
}

export interface CompilationResult {
    success: boolean;
    intent?: import('../../schemas/intent.js').Intent;
    /**
     * The intents the model returned beside `intent`, in order, kept only when the caller asked to stage a
     * batch: the contract plane. Absent on the runtime plane, which compiles one.
     */
    additional_intents?: import('../../schemas/intent.js').Intent[];
    /**
     * The score the model reported, or `undefined` when it reported none.
     *
     * A REQUIRED key that may be undefined, not an optional one: the difference is
     * that the compiler then enumerates every site constructing a result, which is
     * the point — each has to decide what an unscored compilation means rather than
     * inheriting a number nobody produced.
     */
    confidence: number | undefined;
    alternatives?: import('../../schemas/intent.js').Intent[];
    clarification_needed?: boolean;
    clarification_prompt?: string;
    reasoning?: string;
    error?: string;
    _debug?: { system_prompt: string; llm_raw_response?: unknown };
}
