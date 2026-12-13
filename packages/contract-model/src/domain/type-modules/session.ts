// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Session domain types
 */

import type { ChannelName } from '../../schemas/intent-foundation.js';
import type { ConversationTurn } from './compilation.js';
import type { StoredReply } from './response.js';
import type { ReplyLanguage } from './reply-language.js';

/**
 * A turn as a session holds it, carrying the number it is stored under: the session's own count when
 * it was kept, so no reader derives it from a position in a window that trims. A settle keeps it; only a re-base after
 * another writer's turns renumbers it, in place, because the store's bookkeeping of a turn is keyed by the object.
 * The model reads `composeModelHistory` of it, a `ConversationTurn`; an
 * assistant turn here is the reply as structure, with no `content` to read (`conversation` §8).
 */
export type SessionTurn = NewSessionTurn & { turn_number: number };

/** A turn on its way into a session: the session numbers it as it keeps it (`SessionManager`), so no caller does. */
export type NewSessionTurn = Omit<ConversationTurn, 'role' | 'content'> & (
    | { role: 'user' | 'system'; content: string; reply?: undefined; state?: undefined }
    | { role: 'assistant'; reply: StoredReply; content?: undefined; state?: TurnState }
);

/**
 * How an assistant turn settled (`conversation` §6); absent is `answered`. A turn refused before it
 * acted keeps its pair, the assistant turn `failed` with the refusal's code as its reply: no model reads
 * that pair (`composeModelHistory`), and it spends no turn slot. An assistant turn is `pending` from the
 * moment the person's turn is kept until it settles: its reply is the `TURN_INTERRUPTED` refusal it reads
 * as if nothing settles it, nothing reads it as a reply, and no model reads it. A turn settled `failed` with
 * `TURN_INTERRUPTED` was never answered, but unlike a refusal it may have acted before it stopped.
 */
export type TurnState = 'pending' | 'answered' | 'failed';

/** How a turn that has settled settled: what a turn is announced with, once it is. */
export type SettledTurnState = Exclude<TurnState, 'pending'>;


export interface Session {
    tenant_name: string;
    user_name: string;
    // Canonical transport enum — enum-validated at session create.
    channel_name: ChannelName;
    /**
     * The channel-native pseudonym this session converses with,
     * stamped on the session row at creation from the party token.
     *
     * It is on the DURABLE row (`runtime."conversation/sessions".party_ref`) and was
     * missing from this type, so every reader that went through the domain Session —
     * which is every conversational path — could see WHICH CHANNEL a visitor came
     * from but not WHICH VISITOR. `user_name` cannot answer that: it is pinned
     * 'anonymous' for the entire party population.
     *
     * Absent for a named actor. Pairs with `channel_name` (both-or-neither);
     * `actorPartyOf` is the one place that decides whether a given pair is a party.
     */
    party_ref?: string;
    /**
     * Canonical persistence identity for this session — the client-supplied
     * `session_key` (POST /runtime/conversation/sessions). Turns and the session row
     * are stored under this key, so a user can hold multiple concurrent
     * conversations per channel. When absent (internal/event callers that
     * never created a keyed session), identity falls back to the derived
     * `${tenant_name}:${user_name}:${channel}` composite.
     */
    session_key?: string;
    /**
     * Session-level snapshot of the actor's roles, captured at session creation.
     * NOT a security gate — authorization is DB-resolved
     * fresh on every request via permission-check-service. This snapshot exists
     * solely to shape the LLM-compile prompt's actor context and the prompt-
     * visible tool-surface partition. Renamed from `roles` so its non-
     * authoritative semantics are obvious at every read site.
     */
    roles_snapshot: string[];
    history: SessionTurn[];
    metadata: Record<string, unknown>;
    created_at: Date;
    last_activity: Date;
    /**
     * The language the person's messages are in, detected from them and kept once confident.
     * Absent until a message of theirs was confidently detected; the reply then follows the turn's
     * locale. Never the language of the platform's own words, which follow the interface locale.
     */
    reply_language?: ReplyLanguage;
    // Persistent turn counter (monotonic, not reset on history trim)
    turn_count?: number;
    // Conversation session scope + active LLM service.
    // `scope` is the plane the session lives on, set once by the composition that creates or
    // hydrates it and never mutated after: a session with none is a type error, not a runtime default.
    // `llm_service_name` is the pinned service for the session (nullable
    // until first message; the dispatcher assigns it on first turn).
    scope: 'runtime' | 'contract';
    llm_service_name?: string;
}

export interface SessionManagerConfig {
    session_timeout_ms?: number;
    max_history_length?: number;
    cleanup_interval_ms?: number;
}
