// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Confirmation token + challenge — the single source.
 *
 * The gatekeeper write floor issues a stateless-signed consent token when a
 * `requires_confirmation` action is written. Before this module the
 * token travelled as a bare `string` re-declared across ~15 surfaces with a
 * `confirmation_token` (snake) / `confirmationToken` (camel) drift. It is reified
 * here as a branded value + a single wire DTO, imported everywhere the value
 * travels (record-service floor, runtime-api handler, cognitive-engine conversation).
 *
 * Spelling convention: snake_case on the wire / DTO / MCP / session
 * boundary; camelCase on internal TS option objects; one conversion seam
 * (runtime-api header ↔ RecordMutationOptions). The brand travels through both.
 *
 * The SDK does NOT import this — its confirmation types are OpenAPI-generated
 * (snake wire) and guarded byte-identical by @zarel-ai/sdk's own drift tests.
 */

import type { Brand } from '@zarel-ai/core';
import type { HeldWritePlan } from './types/permission.js';

/** The opaque HMAC consent token, format `zct1.<b64url(iat)>.<b64url(hmac)>`.
 *  Minted + verified only by the floor's `ConfirmationTokenService` (crypto lives
 *  there); this brand is the type seam that stops it being confused with any other
 *  string. */
export type ConfirmationToken = Brand<string, 'ConfirmationToken'>;

export const ConfirmationToken = {
    /** Brand a raw token string at the point it is minted (the token service) or
     *  read off the wire (the runtime-api header seam). Format validation is the
     *  token service's job; this only applies the brand. */
    of(raw: string): ConfirmationToken {
        return raw as ConfirmationToken;
    },
} as const;

/** One guard that paused a write, with the prompt the human is shown for it. */
export interface ConfirmationGuard {
    /** The guard's own name: an entity check's `name`, or `<field>__<from>__<to>`
     *  for a state-machine transition. NOT the governed action — a guard name is never an
     *  advertised intent. */
    name: string;
    /** Human-readable prompt for THIS guard, resolved server-side. */
    prompt: string;
}

/** The confirmation challenge surfaced to a caller when a write requires
 *  confirmation — the single named shape replacing the anonymous `{action, prompt,
 *  token, expires_at}` literals. Snake_case (wire/DTO boundary).
 *
 *  ONE challenge per WRITE, not per guard. A write can fire several `confirm`
 *  guards at once (two entity checks, or a check and a transition); each is a
 *  distinct condition the human must be shown, but there is only ever one consent
 *  token, bound to the whole set. Carrying a single `action_name` here made that
 *  unrepresentable: guard A's challenge minted a token that guard B then rejected,
 *  and the retry that satisfied B failed A — an unsatisfiable cycle. */
export interface ConfirmationChallenge {
    /** Every guard that fired on this write. Non-empty; a caller MUST show all of
     *  them — the token covers the whole set, so consenting to one prompt while
     *  another was hidden would sign for a condition never shown. */
    guards: readonly ConfirmationGuard[];
    /** The opaque consent token to echo back on the confirming retry. */
    token: ConfirmationToken;
    /** ISO-8601 expiry — the caller cannot derive it from the opaque token. */
    expires_at: string;
    /** What a conversation's stash of the write is sealed under. */
    held_write?: HeldWritePlan;
    /**
     * The version of the contract the challenge was raised under: the token binds it, so a decision
     * on the challenge is taken under those rules, and its record cites them. Carried on the
     * conversation plane, where the decision is recorded; absent on a surface that records none.
     */
    policy_version?: string;
}

/** The read tool a client on the direct transport asks what became of its challenge with. */
export const CONFIRMATION_OUTCOME_TOOL = 'confirmation_outcome';

/**
 * A write held for a person's decision, as the caller that proposed it is told: the
 * challenge's id, what the person is asked and until when. It carries no token and no write, because
 * the caller is one that cannot consent (a model, a machine), and what would let it consent to
 * itself stays on the server.
 */
export interface PendingPersonDecision {
    readonly _pending_person_decision: true;
    readonly id: string;
    readonly prompt: string;
    readonly guards: readonly ConfirmationGuard[];
    readonly expires_at: string;
}

/** What a client on the direct transport is told when a `confirm` guard fires on its call. */
export interface DirectChallengeRequest extends PendingPersonDecision {
    /** The tool that answers what became of it; the client does not poll by retrying the write. */
    readonly outcome_tool: typeof CONFIRMATION_OUTCOME_TOOL;
}

/**
 * The pending answer in a tool's result, the way {@link extractConfirmationChallenge} reads a challenge:
 * the result itself or its `data`. A flow step reads it so a held write never passes for a written one.
 */
export function extractPendingPersonDecision(result: unknown): PendingPersonDecision | undefined {
    if (typeof result !== 'object' || result === null) return undefined;
    const outer = result as Record<string, unknown>;
    const candidate = outer._pending_person_decision === true
        ? outer
        : (typeof outer.data === 'object' && outer.data !== null ? outer.data as Record<string, unknown> : undefined);
    // The marker alone decides it: a malformed id must not turn a held write into a written one.
    if (candidate?._pending_person_decision !== true) return undefined;
    return {
        _pending_person_decision: true,
        id: typeof candidate.id === 'string' ? candidate.id : '',
        prompt: typeof candidate.prompt === 'string' ? candidate.prompt : '',
        guards: parseConfirmationGuards(candidate.guards),
        expires_at: typeof candidate.expires_at === 'string' ? candidate.expires_at : '',
    };
}

/**
 * What became of a direct challenge. `confirmed` is a decision still being carried out, and
 * `not_carried_out` one whose write did not run, which the person's decision alone does not say.
 */
export type ConfirmationOutcome = 'pending' | 'confirmed' | 'carried_out' | 'not_carried_out' | 'declined' | 'expired';

/**
 * Render a challenge's guard prompts as the ONE string a single-message surface
 * needs (conversation `awaiting_confirmation`, a flow's `suspension_reason`).
 *
 * Single-sourced here rather than joined at each surface: a surface that showed
 * only `guards[0].prompt` would ask for consent to one condition and take it for
 * all of them. Newline-joined, so a single-guard write reads exactly as it did
 * before the set existed and a multi-guard one lists every condition verbatim —
 * nothing is summarized, because summarizing is inventing.
 */
export function confirmationPrompt(guards: readonly ConfirmationGuard[]): string {
    return guards.map((g) => g.prompt).join('\n');
}

/**
 * Lift the floor's success-shaped `_confirmation_required` marker into a
 * {@link ConfirmationChallenge}. The single, shape-tolerant parse of the marker
 * (top-level OR nested under `.data` — the mcp-executor parses `{success,data}`
 * verbatim) reused everywhere the marker is consumed, so a change to the floor's
 * marker shape is edited in exactly ONE place. Returns undefined when the payload
 * is not a complete confirmation marker (nothing to round-trip).
 */
export function extractConfirmationChallenge(result: unknown): ConfirmationChallenge | undefined {
    if (typeof result !== 'object' || result === null) return undefined;
    const outer = result as Record<string, unknown>;
    const marker = outer._confirmation_required === true
        ? outer
        : (typeof outer.data === 'object' && outer.data !== null
            && (outer.data as Record<string, unknown>)._confirmation_required === true
            ? (outer.data as Record<string, unknown>)
            : undefined);
    if (!marker) return undefined;
    if (typeof marker.confirmation_token !== 'string') return undefined;
    const guards = parseConfirmationGuards(marker.guards);
    if (guards.length === 0) return undefined;
    return {
        guards,
        token: ConfirmationToken.of(marker.confirmation_token),
        expires_at: typeof marker.expires_at === 'string' ? marker.expires_at : '',
        ...(typeof marker.policy_version === 'string' ? { policy_version: marker.policy_version } : {}),
    };
}

/**
 * Parse a confirmation marker's `guards` array. An entry missing a name is dropped
 * rather than defaulted: a nameless guard cannot be matched, audited or
 * re-prompted, and an empty result is read by every caller as "not a confirmation"
 * — which fails closed (the write stays unapplied) instead of round-tripping a
 * challenge the human cannot be shown.
 *
 * Exported because the marker is parsed at two boundaries with different envelopes
 * ({@link extractConfirmationChallenge} for the flow/tool result, the
 * cognitive-engine's `extractMcpConfirmation` for the native MCP one). The
 * ENVELOPES differ; the guard list does not, and a second copy of this would be
 * the drift that reified this module in the first place.
 */
export function parseConfirmationGuards(raw: unknown): ConfirmationGuard[] {
    if (!Array.isArray(raw)) return [];
    const out: ConfirmationGuard[] = [];
    for (const entry of raw) {
        if (typeof entry !== 'object' || entry === null) continue;
        const { name, prompt } = entry as Record<string, unknown>;
        if (typeof name !== 'string' || name.length === 0) continue;
        out.push({ name, prompt: typeof prompt === 'string' ? prompt : `Confirm "${name}"` });
    }
    return out;
}
