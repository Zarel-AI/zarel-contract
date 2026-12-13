// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Conversation domain types
 */

import type { ProviderOutage } from '../llm-usage.js';
import type { Audience, Modality } from '../types/treatment.js';

/**
 * One conversation turn, as its caller asks for it: a person's MESSAGE, or their DECISION on the
 * challenge the previous turn raised. Never both: a decision is not words the person wrote, so it
 * carries none, and the runtime says it in the person's own language when it keeps the turn
 * (`decisionWordsFor`), which is what the history shows and what the reply is written after.
 */
export type ConversationRequest = ConversationMessageRequest | ConversationDecisionRequest;

/** A turn the person wrote. */
export interface ConversationMessageRequest extends ConversationTurnRequest {
    message: string;
    confirmation?: never;
}

/** A turn that is the person's decision on a pending confirmation, and nothing they wrote. */
export interface ConversationDecisionRequest extends ConversationTurnRequest {
    message?: never;
    /**
     * The actor's DECISION on the challenge the previous turn raised. It is the only way a
     * conversation satisfies a contract-required confirmation: the runtime replays the stashed
     * write with its bound token (or resumes the paused flow) without asking the model anything.
     * The model's reading of a turn can no longer produce consent. A text channel reaches the
     * same decision by replying the challenge's code, which the runtime matches before the model
     * runs.
     */
    confirmation: ConversationConfirmationDecision;
}

/** What every turn carries, whichever kind it is. */
export interface ConversationTurnRequest {
    metadata?: Record<string, unknown>;
    /**
     * Per-turn treatment-resolution overrides the CALLER supplies.
     *
     * NO `channel_name`. It used to be here and it used to WIN: both consumers spread
     * `{ channel_name, ...request.interaction }` with the spread SECOND, so a body key replaced
     * the session's channel for treatment resolution — and the resolved context is PERSISTED, so
     * a turn sent on a `desk` session with `interaction.channel_name: whatsapp` left `whatsapp`
     * on the row. The platform had already ruled the other way one door over:
     * `POST /runtime/conversation/sessions` answers `403 SESSION_CHANNEL_MISMATCH` for a body
     * channel that contradicts a party credential. A turn-level key that selects another
     * channel's profile with no such re-binding is a route around that refusal, and nothing in
     * the tree ever sent it. The channel a turn is rendered for is the SESSION's, composed in
     * `channelOverridesFor` where the session's value goes last and wins by construction rather
     * than by spread order.
     *
     * `locale` and `timezone` ARE here, and were not: `buildInteractionContext` resolves
     * `overrides.locale ?? config?.treatment?.locale` and `overrides.timezone ?? config?.timezone`
     * off keys no type in the chain declared, so they travelled from the wire to `ChannelContext`
     * invisibly at every hop. (This `locale` is the TREATMENT locale, not `?locale=` — that one
     * resolves `actorLocale` through `resolveEffectiveLocale` and never reaches these overrides.)
     */
    interaction?: {
        audience?: Audience;
        modality?: Modality;
        platform?: string;
        locale?: string;
        timezone?: string;
    };
    /**
     * Explicit session pin lookup.
     * Resolved against `runtime.conversation_sessions`; no lazy creation.
     */
    session_key?: string;
    /**
     * Per-turn LLM service override. Wins
     * over session pin and catalog priority walk. Hard-fails on auth or
     * missing credential.
     */
    llm_service?: string;
    /**
     * Per-turn locale override for system-prompt assembly.
     * When present and supported, wins over `actor.preferences.language`.
     * Threaded from the runtime-api / contract-api `?locale=` query (locale-resolver
     * middleware → req.locale → route handler → ConversationService). Background
     * (non-HTTP) flows omit this and the resolver falls back to actor
     * identity.
     */
    locale?: string;
}

/** A structured decision on a pending confirmation, addressed by its server-minted id. */
export interface ConversationConfirmationDecision {
    id: string;
    decision: 'confirm' | 'decline';
}

/**
 * The challenge a turn left pending, as the client sees it. Never the token: the token
 * stays server-side, and a client answers by `id` (or a text channel by `code`).
 */
export interface ConversationPendingConfirmation {
    /** Server-minted, one-shot: a decision on it clears it. */
    id: string;
    /** `action` — a standalone governed write; `flow` — a flow paused on a confirmation step. */
    scope: 'action' | 'flow';
    /** The fired guards' prompt, composed by the floor. */
    prompt?: string;
    /** The guards that fired; the decision covers all of them. */
    guards?: string[];
    /** ISO expiry of the bound token. A decision after it re-challenges. */
    expires_at?: string;
    /** Short code a text channel replies with (`CONFIRM <code>` / `CANCEL <code>`). */
    code: string;
}

/**
 * A person-run MCP server the turn could not call because the caller has not connected to it
 * (ADR-0152 D4): an `authorization_code` server whose call was refused `delegation_missing`. The
 * client offers the connection: `POST /runtime/mcp/connections/{namespace}` answers the URL the
 * person consents at. Never a URL itself, so nothing the model wrote can be one.
 */
export interface ConversationConnectionRequired {
    /** The declared `mcp_servers[].namespace` to connect to. */
    namespace: string;
}

/**
 * An approval request the turn raised or listed, and the page a person decides it on. An approval is
 * decided only there, never in a conversation (`regulatory.md` §3), and the URL is the composition's,
 * never one the model wrote.
 */
export interface ConversationPendingApproval {
    id: string;
    url: string;
}

export interface ConversationDebugError {
    source: string;
    message: string;
    metadata?: Record<string, unknown>;
}

export interface ConversationDebugInfo {
    enabled: boolean;
    system_prompt?: string;
    llm_raw_response?: unknown;
    errors?: ConversationDebugError[];
    /** Flow router debug payload (handler, flow_state, steps, etc.) */
    flow?: Record<string, unknown>;
    /** Resolved interaction context (channel, audience, renderer) */
    interaction?: {
        channel_name: string;
        audience: Audience;
        modality: Modality;
        renderer_name?: string;
        output_type?: string;
    };
}

/**
 * The conversation ceiling a turn met AFTER it had acted. The turn is answered — what it did
 * happened — and this says which ceiling stopped its remaining model calls.
 */
export interface ConversationCeiling {
    readonly code: 'CONVERSATION_TURN_LIMIT' | 'CONVERSATION_TOKEN_LIMIT';
    readonly window: 'session' | 'day' | 'month';
}

/**
 * The steps a flow run took, by their declared names: what a turn a flow answered reports of the
 * run's progress. Names only, never a step's values, so it is kept with the turn's answer under the
 * session's key, while the run's state stays sealed under the run's.
 *
 * Per RUN, as `FlowResult` counts them: a resume reports what it completed and skipped itself, and a
 * step an earlier run of the same instance completed before a pause is in neither list.
 */
export interface ConversationFlowSteps {
    completed: string[];
    skipped: string[];
}

export interface ConversationResponse {
    success: boolean;
    message: string;
    intent_type?: string;
    intent_id?: string;
    data?: unknown;
    /** On a turn a flow run answered, the steps it completed and skipped. */
    flow_steps?: ConversationFlowSteps;
    clarification_needed?: boolean;
    suggestions?: string[];
    error?: string;
    // Total token cost of this turn (sum over all LLM calls). Read by
    // the runtime-api conversation-send route to charge the token windows post-turn.
    usage_total_tokens?: number;
    // The sequence number of the INBOUND (user) turn this send produced, so the caller can
    // address its own turn in the session's history.
    conversation_turn_seq?: number;
    /** Present while a confirmation is pending in this session after the turn. */
    pending_confirmation?: ConversationPendingConfirmation;
    /** The servers the caller must connect to before a call this turn made can be sent. */
    connections_required?: ConversationConnectionRequired[];
    /** The approval requests this turn raised or listed, each with where a person decides it. */
    pending_approvals?: ConversationPendingApproval[];
    /** Present when a ceiling refused a model call after the turn acted. */
    ceiling?: ConversationCeiling;
    _debug?: ConversationDebugInfo;
}

/**
 * What moved one turn off a service, on the row of the turn it answered: which services a provider
 * outage failed, which it left at their cap (spec 20261209-183323), and what each service was charged, in
 * tokens. The turn's `total_tokens` also holds what its embedding calls spent, which is no LLM service's.
 */
export interface TurnFailoverRecord {
    readonly failed: ReadonlyArray<{ readonly service: string; readonly outage: ProviderOutage }>;
    /** The services the turn left because their cap did not admit a call: no provider failed them. Absent when none. */
    readonly capped?: ReadonlyArray<string>;
    readonly charged: Readonly<Record<string, number>>;
}

/** What an assistant turn's row carries once an outage or a cap moved the turn: the service it ended on, and the record. */
export interface TurnAttribution {
    readonly llm_service_name: string;
    readonly llm_failover: TurnFailoverRecord;
}
