// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The occurrence a topic-gate hard refusal produces, as a `system.event` rule sees it.
 *
 * Declared once because both sides read it: the publish validator holds a rule on it to what it
 * carries (a webhook may include only these keys, a condition reads them bare), and the runtime
 * builds exactly this payload in the transaction of the refusal's audit row.
 */

/** The event name a `system.event` rule reacts to a hard refusal with. */
export const TOPIC_GATE_HARD_REFUSED_EVENT = 'topic_gate.hard_refused' as const;

/**
 * The category a refusal is recorded and announced under when no declared category matched: the
 * reserved fallback's `element_name` (ADR-0107 D6; its YAML key is `_hard_fallback`).
 */
export const HARD_REFUSAL_FALLBACK_CATEGORY = 'hard_fallback' as const;

/**
 * The closed payload of a `topic_gate.hard_refused` occurrence — what a webhook `include` may name
 * and a condition may read. It never carries the user's text, masked or not: the refusal's audit
 * row keeps its hash, and so does this.
 *
 * - `category` — the hard-refusal category that matched, as the audit records it (`hard_fallback`
 *   when no category did); what a rule filters on (`category == 'gas_emergency'`);
 * - `reason` — why the gate decided as it did (the audit's `reason`);
 * - `refusal_id` — the id of the refusal's audit row;
 * - `input_digest` — an HMAC of the refused input under a key derived from its session's, the digest the
 *   audit row keeps: it means nothing outside that session, and dies with an erasure reaching it;
 * - `trace_id` — the trace of the turn that was refused;
 * - `channel_name` — the channel the turn came in on, or `null` when the turn named none.
 */
export const TOPIC_GATE_HARD_REFUSED_PAYLOAD_KEYS = ['category', 'reason', 'refusal_id', 'input_digest', 'trace_id', 'channel_name'] as const;

export interface TopicGateHardRefusedPayload {
    readonly category: string;
    readonly reason: string;
    readonly refusal_id: string;
    readonly input_digest: string;
    readonly trace_id: string;
    readonly channel_name: string | null;
}
