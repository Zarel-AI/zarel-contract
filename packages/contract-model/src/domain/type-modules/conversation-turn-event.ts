// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Conversation turn event port.
 *
 * Every conversation turn persisted through the single `persistSession` write owes a
 * `conversation.turn_created` occurrence, written to `events/outbox` in the turn's transaction and
 * delivered through this sink. The port lives at L0 so
 * data-access (L1) can receive an implementation by injection without any
 * upward import; implementations are composed at the binaries (runtime-api,
 * task-worker).
 *
 * The occurrence is metadata-only by design — it never carries message
 * content. Consumers fetch content through the existing read API.
 */

import type { SettledTurnState } from './session.js';

/**
 * Correlation block present only on turns produced by a flow resume.
 *
 * THIS SET IS NOT THE ENGINE'S SET, and the difference is load-bearing. `ResumeDisposition` in
 * `flow-engine/src/resume-operation.ts` also carries `awaiting_decision` — a run HOLDING at an
 * approval gate — which never becomes a turn: both planes require a `conversationResponse`
 * before they post one, and the hold deliberately returns none so the conversation keeps working.
 * Publishing it here would put a value on `conversation.turn_created` that nothing can ever emit.
 *
 * The two were joined by NOTHING — `appendOutcomeTurn` took a bare `string` — so the engine could
 * grow a disposition and this contract would neither admit it nor complain. The parameter is typed
 * off this declaration now, which makes a disposition that is not publishable a COMPILE error at
 * the seam that would have published it.
 */
export interface ConversationTurnFlowCorrelation {
    readonly flow_name: string;
    readonly flow_instance_id: string;
    readonly disposition: 'resumed' | 'rejected' | 're_paused' | 'deferred' | 'failed';
}

export interface ConversationTurnOccurrence {
    readonly tenant_name: string;
    readonly session_key: string;
    readonly turn_number: number;
    readonly role: string;
    /**
     * How the turn settled (`conversation` §6): `failed` is an assistant turn refused before it
     * acted, answering the person's turn with no reply. Without it a subscriber read a refusal as an
     * answer, and fetched a transcript turn that holds only a code.
     */
    readonly state: SettledTurnState;
    readonly intent_type?: string;
    readonly flow?: ConversationTurnFlowCorrelation;
    readonly created_at: string;
    /**
     * The session's declared channel. Metadata-only,
     * the same value the `channel.ingress`/`channel.egress` audit rows carry. Lets a
     * webhook's subscriber tell its own channel's turns from another's: nothing filters
     * on it server-side. Absent on turns from sessions with no channel.
     */
    readonly channel_name?: string;
}

/**
 * Which owed occurrence a delivery is. The turn's write commits a durable row for its
 * `conversation.turn_created`, and `occurrenceId` is that row's id: the after-commit delivery and
 * every re-drive of the row carry the same one, so a webhook that already went out is recognised
 * rather than sent again under a new identity.
 */
export interface ConversationTurnDelivery {
    readonly occurrenceId: string;
}

/**
 * Sink invoked after a turn row and the row owing its occurrence commit, and again by the sweep for
 * an owed row the first delivery did not hand off. It THROWS when it could not hand the occurrence
 * off: the owed row then stays pending for the sweep. The turn write never fails because of it —
 * the turn has already committed, and the caller catches.
 */
export interface ConversationTurnEventSink {
    turnAppended(occurrence: ConversationTurnOccurrence, delivery: ConversationTurnDelivery): Promise<void>;
}
