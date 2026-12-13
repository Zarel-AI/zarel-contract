// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Conversation session persistence domain types.
 *
 * Maps to the runtime."conversation/*" tables.
 * Naming: DB columns are snake_case,
 * TS types use the same names for DB-mapped records.
 */

// ============================================================================
// Session Record (maps to runtime."conversation/sessions")
// ============================================================================

export type ConversationSessionStatus = 'active' | 'expired' | 'cleared';

// Scope is immutable per session; pinned llm_service
// is the active service for the session (nullable until first message).
// Canonical declaration lives in domain/types/llm-service.ts; re-exported
// here so the conversation-session module remains self-contained.
import type { ConversationScope } from '../types/llm-service.js';
import type { ChannelName } from '../../schemas/intent-foundation.js';
import type { ReplyLanguage } from './reply-language.js';
import type { StoredReply, TurnModelForm } from './response.js';
import type { TurnState } from './session.js';
export type { ConversationScope };

export interface ConversationSessionRecord {
    readonly tenant_name: string;
    readonly session_key: string;
    readonly user_name: string;
    readonly channel_name: ChannelName;
    /**
     * Session-level snapshot of the actor's roles, captured at session creation.
     * NOT a security gate — authorization is DB-resolved
     * fresh on every request. This snapshot exists solely to shape the LLM-
     * compile prompt's actor context and the prompt-visible tool-surface
     * partition.
     */
    readonly roles_snapshot: string[];
    /**
     * The channel-native party pseudonym (`party_ref`) this session
     * converses with. Populated by the transition at session creation from the party
     * token; a keyed pseudonym, never raw PII. The 1:1 session↔party
     * binding (a unique session_key per party) is what lets an egress
     * directive — including an ASYNC one (HITL resume) with no request context —
     * name its recipient. Absent on non-party sessions.
     */
    readonly party_ref?: string;
    readonly status: ConversationSessionStatus;
    readonly metadata: Record<string, unknown>;
    /** The language the person's messages are in, kept once confidently detected. */
    readonly reply_language?: ReplyLanguage;
    readonly turn_count: number;
    readonly scope: ConversationScope;
    readonly llm_service_name: string | null;
    readonly created_at: Date;
    readonly updated_at: Date;
    readonly last_activity: Date;
    /**
     * The row's version, bumped by the database on every UPDATE whoever writes it. Present on a
     * record READ from the row; absent on one being created. A writer persists against the version
     * it read (compare-and-set), so two writers of one session — a conversational turn and the task
     * worker resuming its run — learn of each other instead of overwriting each other.
     */
    readonly version?: number;
}

/**
 * What persisting a session answered. `persisted: false` means the row was not at the version the
 * writer read (or, creating, already existed): another writer got there first, and the caller
 * re-reads, merges its own changes over what it finds, and tries again.
 */
export type SessionPersistOutcome =
    | { readonly persisted: true; readonly version: number }
    | { readonly persisted: false };

// ============================================================================
// Turn Record (maps to runtime."conversation/turns")
// ============================================================================

/**
 * The facts of an inbound channel crossing, carried by the user turn it produced to the write
 * that persists that turn, where the metadata-only `channel.ingress` record is built and appended
 * in the same transaction. Never a column of the turn: it is the record's input, and the record is
 * a chained event. Holds pseudonyms and attestation only, never an address or a message body.
 */
export interface ConversationTurnIngress {
    readonly channel_name: string;
    /** The party pseudonym (64 hex), never an address. */
    readonly party_ref: string;
    /**
     * The per-message key a channel provided. Absent for a channel that has none, and the key is
     * then derived per submission from the session and the turn number.
     */
    readonly idempotency_key?: string;
    readonly channel_message_id?: string;
    readonly channel_signature_verified: boolean;
    readonly provider_timestamp?: string;
    readonly runtime_timestamp: string;
    readonly correlation_id?: string;
    readonly attested_by: 'runtime' | 'channel_provider';
}

interface ConversationTurnFacts {
    readonly tenant_name: string;
    readonly session_key: string;
    readonly turn_number: number;
    /** Its session's key is gone, so the body is the erased placeholder and no words of that spelling (ADR-0153 Amendment 5). */
    readonly content_erased?: true;
    /** What the model reads of this turn. A user turn has none; read back, an assistant turn without one holds nothing for the model. */
    readonly model_form?: TurnModelForm;
    readonly intent_id?: string;
    readonly intent_type?: string;
    readonly metadata?: Record<string, unknown>;
    // Per-turn observability of the dispatch decision.
    // Required for runtime-emitted turns; nullable here so legacy /
    // assistant-side rows can still be modeled until they are migrated.
    readonly scope?: ConversationScope;
    readonly llm_service_name?: string;
    // Per-turn total token cost (prompt + completion, summed over all
    // LLM calls in the turn). Nullable for rows predating the column or when
    // metering failed; 0 for a turn with no model call.
    readonly total_tokens?: number;
    /** A user turn's inbound crossing, recorded as `channel.ingress` by the write that inserts it. */
    readonly ingress?: ConversationTurnIngress;
    readonly created_at: Date;
}

/**
 * What a stored turn holds. A person's words and a system turn are text. An assistant turn is the reply
 * as structure and has no `content` to read (`conversation` §8): a reader that answers one renders it.
 */
export type ConversationTurnBody =
    | { readonly role: 'user' | 'system'; readonly content: string; readonly reply?: undefined; readonly state?: undefined }
    /** `state`: how the turn settled (`TurnState`); absent is `answered`. */
    | { readonly role: 'assistant'; readonly reply: StoredReply; readonly content?: undefined; readonly state?: TurnState };

export type ConversationTurnRecord = ConversationTurnFacts & ConversationTurnBody;

// ============================================================================
// Action Record (maps to runtime."conversation/actions")
// ============================================================================

export interface ConversationActionRecord {
    readonly id?: string;
    readonly tenant_name: string;
    readonly session_key: string;
    readonly turn_number: number;
    readonly action_type: 'record.created' | 'record.updated' | 'record.deleted';
    readonly entity_name: string;
    readonly record_id: string;
    readonly action_data?: Record<string, unknown>;
    readonly changed_fields?: string[];
    readonly actor?: string;
    readonly created_at?: Date;
}

// ============================================================================
// Query / Projection Types
// ============================================================================

export interface ConversationSessionSummary {
    readonly tenant_name: string;
    readonly session_key: string;
    readonly user_name: string;
    readonly channel_name: ChannelName;
    readonly status: ConversationSessionStatus;
    readonly turn_count: number;
    readonly scope: ConversationScope;
    readonly llm_service_name: string | null;
    readonly created_at: Date;
    readonly last_activity: Date;
}

/**
 * A session and its turns: what a conversation is resumed from. It holds no action, whose record data
 * opens only under its subject's key, so resuming a conversation never waits on a key.
 */
export interface ConversationSessionWithTurns {
    readonly session: ConversationSessionRecord;
    readonly turns: ConversationTurnRecord[];
}

export interface ConversationSessionListFilters {
    readonly user_name?: string;
    /**
     * The party pseudonym. Load-bearing for the actor-scoped listing: every
     * channel/party token is minted `user_name: 'anonymous'`, so filtering on the
     * user name alone puts EVERY party in one partition and each of them sees all
     * the others' sessions. `null` selects the rows that carry no party (ordinary
     * tenant users), which is what an unscoped `user_name` filter used to imply.
     */
    readonly party_ref?: string | null;
    readonly channel_name?: ChannelName;
    readonly status?: ConversationSessionStatus;
    readonly from?: Date;
    readonly to?: Date;
    readonly limit?: number;
    readonly offset?: number;
}
