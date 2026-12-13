// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Orchestration domain types
 */

import type { Locale } from '../../parser/locale.js';
import type { ConfirmationToken } from '../confirmation.js';
import type { ExternalMcpFailureClassification, ExternalMcpOutcome, PersonProof } from '../orchestrator-ports.js';

export interface ReferenceLookup {
    readonly entity: string;
    /** `null` when nothing a person says can find a record of it: an id is still held, a text is the write's to judge. */
    readonly label_field: string | null;
}

export interface ExecutionContext {
    tenant_name: string;
    session_id: string;
    actor_id: string;
    roles: string[];
    available_entity_names: readonly string[];
    /**
     * A conversation's reference fields, by `<entity>.<field>`: the entity each points at and the
     * field that labels a record of it. Absent where no person is talking, so a value is passed on
     * as written; present, a text value of such a field names a record and is looked up.
     */
    reference_lookups?: ReadonlyMap<string, ReferenceLookup>;
    /** Everything said in the conversation so far, the turn included: an id a reference names has to be in it. */
    conversation_words?: string;
    turn_number?: number;
    /** Definer rights: trusted assumed role for headless flow writes. */
    assumed_role?: string;
    /**
     * The acting party (both-or-neither), carried from the
     * conversation session so a tool call made ON BEHALF of a channel visitor still
     * says WHICH visitor.
     *
     * `actor_id` cannot: every party token is minted `user_name: 'anonymous'`, so it
     * names the whole visitor population. Without these the tool path reached the
     * write floor with no party at all — the confirmation digest bound
     * `party_ref:null` for every visitor alike, and a consent token minted by one
     * verified the write of another. Trusted-context only: the mcp-executor forwards
     * them as reserved `_`-prefixed params (LLM-supplied copies stripped first), the
     * same trust boundary `assumed_role` rides.
     */
    channel_name?: string;
    party_ref?: string;
    /**
     * The turn's effective locale, resolved once by the conversation, so text the
     * write floor renders for the actor — a `confirm` guard's prompt — is in the language
     * the turn is in. Presentation only, like `UserContext.locale`: never an authorization
     * input and not part of the consent digest. Absent for a headless caller, which the
     * floor reads as canonical. Trusted-context only: forwarded as the reserved `_locale`.
     */
    locale?: Locale;
    /**
     * WHO the run this call belongs to is on behalf of, when that is not its actor — a run a
     * completion cascade started as the automation actor. PROVENANCE ONLY: it reaches the write's
     * `UserContext.origin` so an approval request it raises records its originator, and nothing
     * authorizes on it. Trusted-context only, forwarded as the reserved `_origin` (LLM-supplied
     * copies stripped first), the same boundary as `assumed_role` and the party pair.
     */
    origin?: import('../types/permission.js').OriginIdentity;
    /**
     * the unattended run this call belongs to. Set by the flow engine on a `headless`
     * flow's step, and nowhere else: it reaches the write's `UserContext.unattended_run`, so a
     * `confirm` guard raises an approval request instead of asking a party who is not there.
     * Trusted-context only, forwarded as the reserved `_unattended_run`.
     */
    unattended_run?: import('../types/permission.js').UnattendedRun;
    /**
     * The flow run this call's results flow into — the instance whose step makes it, attended or
     * not. It reaches `UserContext.run_instance_id`, so a record read links its subject to the
     * run's key before it opens a `personal` value (ADR-0153 D4). Set by the flow engine on
     * every step it dispatches, and nowhere else. Trusted-context only, forwarded as the reserved
     * `_run_instance_id`.
     */
    run_instance_id?: string;
    /**
     * The step of that run making this call: it reaches `UserContext.run_step`, which every verdict
     * of the call names. Set by the flow engine on every step it dispatches, and nowhere
     * else. Trusted-context only, forwarded as the reserved `_run_step`.
     */
    run_step?: string;
    /**
     * The conversation session this call's results flow into: it reaches
     * `UserContext.conversation_session`, so a record read links its subject to the session's key
     * (ADR-0153 Amendment 5). Set by the conversation on every turn it dispatches, and nowhere
     * else. Trusted-context only, forwarded as the reserved `_conversation_session`.
     */
    conversation_session?: string;
    /**
     * The conversation's hold on this dispatch: it reaches `UserContext.conversation_hold`.
     * Set by the conversation and nowhere else. Trusted-context only, forwarded as the reserved
     * `_conversation_hold`.
     */
    conversation_hold?: import('../types/permission.js').ConversationHold;
    /**
     * The self-confirmation consent token for the confirming
     * conversation turn. Server-injected ONLY (from the session-stashed pending confirmation)
     * — the mcp-executor forwards it as the trusted `_confirmation_token` tool param
     * and lists that key in RESERVED_CONTEXT_KEYS so an LLM can never forge one.
     */
    confirmation_token?: ConfirmationToken;
    /**
     * The resolved governed action's
     * name for the current dispatch (flow action step, conversational
     * action.<name> intent, planner step). Trusted-context only — the mcp-executor forwards
     * it as the reserved `_action_name` tool param (LLM copies stripped) and
     * the write floor re-resolves it against the action projection, so it
     * selects WHICH action's gates apply and can never bypass them. Required
     * for every governed verb, however many named actions it carries: the
     * floor refuses a nameless write of one.
     */
    action_name?: string;
    /**
     * The person's presence on this turn (ADR-0152 D3): their own runtime token, as the request that
     * carries the turn presented it, for a person-run server's token exchange. Set by the
     * conversation from the turn's request, and nowhere else; absent on a headless or channel turn.
     * Trusted-context only, and never forwarded as a tool parameter: the external dispatch reads it,
     * and a {@link PersonProof} serialises as its person alone.
     */
    person_proof?: PersonProof;
}

export interface MCPCallRecord {
    tool_name: string;
    parameters: Record<string, unknown>;
    timestamp: string;
    duration_ms: number;
    success: boolean;
    result?: unknown;
    error?: string;
    // Provenance tagging for native vs external MCP calls.
    // Optional for backward compatibility — absent ⇒ native.
    provenance?: 'native' | 'external';
    // Namespace of the external server (populated when provenance='external').
    server_name?: string;
    // Failure classification (populated on external failures): the external client's own
    // vocabulary, never restated, plus the native executor's one class.
    classification?: ExternalMcpFailureClassification | 'native_failure';
    // What an external failure established about the destination: `unknown` when the request was
    // written and nothing said whether it took effect.
    outcome?: ExternalMcpOutcome;
}

export interface ExecutionResult {
    success: boolean;
    intent: import('../../schemas/intent.js').Intent;
    status: import('../../schemas/intent.js').IntentStatus;
    result?: unknown;
    error?: string;
    /**
     * Why an external call failed or has an unknown outcome — the client's own class (`timeout`,
     * `transport`, `upstream_error`, …), carried on the result itself so `status: 'unknown'` always
     * says what left the outcome open.
     */
    classification?: ExternalMcpFailureClassification;
    /**
     * For a write a rule refused, the rule's words, which the reply states as they are: the
     * model never words a refusal.
     */
    violation?: import('../types/validation-violation.js').RefusalWords;
    mcp_calls?: MCPCallRecord[];
    /**
     * When an action.<name> intent was resolved deterministically to an
     * underlying entity intent, this carries the resolved action name for telemetry
     * and governance attribution. Absent for direct entity-intent invocations.
     */
    resolved_via_action?: string;
    /**
     * TRUE when `intent` is an envelope the engine ASSEMBLED, not an intent a
     * compiler produced — so its `intent_id` identifies nothing and its
     * `intent_type` was derived rather than compiled.
     *
     * Today exactly one producer sets it: the multi-step planning path, which
     * executes a plan the LLM authored and has no compiled intent to name the turn
     * with. `ExecutionResult.intent` is required, so the envelope has to exist; what
     * must NOT happen is that it be RECORDED as a compiled intent's identity.
     *
     * Consumers that persist or report an intent identity MUST treat this as
     * absence, not as a value: `conversation/turns.intent_id` and `.intent_type` are
     * both nullable, and they feed `runtime.trace_anchors` → the trace projection →
     * `trace.json` inside the SIGNED evidence bundle. A manufactured UUID there is
     * strictly worse than a null — an auditor cannot tell it from an answer.
     */
    intent_is_uncompiled?: true;
    _debug?: { system_prompt: string; llm_raw_response?: unknown };
}
