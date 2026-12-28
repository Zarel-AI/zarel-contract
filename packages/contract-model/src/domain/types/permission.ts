// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Permission domain types
 *
 * Types for RBAC, policies, roles, and user assignments.
 */

import { isPersonIdentity } from '@zarel-ai/core';

import type { Locale } from '../../parser/locale.js';
import type { Producer } from '../provenance/producer-rule.js';
import type { LocalizedContent } from './localized-content.js';
import type { RecordPredicate } from './authorization-conditions.js';

// ============================================================================
// PERMISSION ENUMS & SCHEMAS
// ============================================================================

/**
 * Every grantable policy action.
 *
 * The ARRAY is the declaration and {@link PolicyAction} is DERIVED from it, rather than a union
 * hand-written here beside a list hand-written elsewhere — which is exactly what this replaced:
 * `schemas/tool-catalog.ts` re-spelled the same seven in a `z.enum`, and nothing kept the two
 * equal. Deriving makes the divergence unrepresentable rather than merely detectable, and it
 * gives the two consumers that need these as VALUES — the published tool-catalog enum and the
 * effective-authorizations introspection route — one place to read them from.
 *
 * Order is load-bearing in one place: the introspection route iterates this list, so it decides
 * the order of `entity_permissions[].actions`. CRUD-first is the order that list has always had.
 */
// `assign_owner` is a policy row like any other (the per-entity authority to create a record
// owned by someone else) but NOT an operation: it has no tool and no record intent, so the tool
// catalog skips it and the introspection route asks the operation verbs only.
// `sync` likewise: the sync door's authority over a synced entity (ADR-0152 D6), and no tool's.
// `erase` likewise: the erasure door's authority over the data subject entity (ADR-0153 D7, ADR-0157), and no tool's.
export const POLICY_ACTIONS = ['create', 'read', 'update', 'delete', 'list', 'import', 'export', 'assign_owner', 'sync', 'availability', 'erase'] as const;

export type PolicyAction = (typeof POLICY_ACTIONS)[number];

/**
 * What an actor may do with the records of one entity under one action:
 * every record (`full`), only the ones they own (`owner`), only the ones a `when.record` grant holds for (`record`),
 * or nothing (`none`). `record` is what a MENU answers: the record-free verdict a door decides on (`AccessDecision.scope`) is
 * never `record`, because a grant that needs a record is judged against one.
 *
 * Declared HERE, beside `PolicyAction`, and not in the package that resolves it, because
 * two Layer-2 packages have to name the same verdict: `record-authorization` derives it
 * from the policy rows, and `cognitive-engine` consumes it through a port to decide which
 * actions the LLM is even shown. A second structurally-identical union in the consumer
 * would be a second declaration of the rule — the shape both ends agree on has to have one
 * home, and it is the domain package both already depend on.
 */
export type RecordAccessScope = 'full' | 'owner' | 'record' | 'none';

/**
 * The verbs a bare `<entity>.<verb>` record intent can carry — the ones the runtime dispatcher
 * routes, `availability` (an entity's free times) among them. A subset of {@link PolicyAction}: `import`/`export` are grantable but have no record
 * intent form.
 */
export type RecordOperationVerb = 'create' | 'read' | 'update' | 'delete' | 'list' | 'availability';

/**
 * One record operation an actor MAY invoke, and at what scope.
 *
 * This replaced the `<entity>:<action>[:owner]` capability STRING as the thing the prompt is
 * built from. The string was a lossy encoding that every consumer re-parsed by hand
 * (`buildIntentProtocol` sliced it at the first colon and split the remainder), and it was
 * produced by a derivation that ignored policy `conditions` and depended on entity declaration
 * order — so the LLM's record menu could disagree with the write floor about the same pair.
 * The scope is `full` or `owner` only: a `none` verdict is not a grant, so it is absent rather
 * than representable, and no consumer can render a denial as an offer.
 */
export interface RecordOperationGrant {
    readonly entity: string;
    readonly verb: RecordOperationVerb;
    readonly scope: Exclude<RecordAccessScope, 'none'>;
    /**
     * The `when.record` grants that reach rows beyond `scope`'s (the whole of the reach when `scope` is `record`), compiled
     * for the actor: what a count or a list of this grant reads by. Absent when none, and never beside `full`.
     */
    readonly recordGrants?: ReadonlyArray<RecordPredicate>;
}

// ============================================================================
// USER CONTEXT
// ============================================================================

/** What a person has declared about themselves, as their identity carries it (the token's `preferences` claim). */
export interface PersonPreferences {
    /** A language tag as the person declared it (`es`, `es-AR`): link 2a of the one locale resolution (`resolveLocale`). */
    readonly language?: string;
}

export interface UserContext {
    readonly user_name: string;
    readonly tenant_name: string;
    /** The identity's declared preferences, from the token. Absent when the identity declares none, and on a headless actor. */
    readonly preferences?: PersonPreferences;
    readonly user_agent?: string;
    /**
     * Definer-rights: a single assumed role that AUTHORIZES
     * this actor's write, in place of the actor's own DB-derived roles. Set ONLY
     * on the trusted headless `flow.start` path (mcp-server copies it from
     * `authInfo.extra`, which the public HTTP/JWT transport never populates from
     * tool params). `flow.start` sets it only for a role STORED `assumable`.
     * When present, write authz checks `[assumed_role, 'public']` — never the
     * actor's roles. Absent ⇒ normal DB-derived authz (the default everywhere).
     */
    readonly assumed_role?: string;
    /**
     * The party-token binding claims — a channel-native
     * identity (`channel` + keyed pseudonym `party_ref`), verified onto the token
     * at the REST edge. They NEVER carry roles; they are the KEY the role chokepoint
     * (`getUserRoles`) uses to look up a verified `channel_identities` binding and
     * resolve the bound user's roles CLAMPED to the channel's elevation ceiling
     * (server-derived, never from the token). Present only on an
     * anonymous party token (both-or-neither). Absent ⇒ normal actor authz.
     */
    readonly channel_name?: string;
    readonly party_ref?: string;
    /**
     * WHERE AN ANONYMOUS VISITOR CAME FROM: their network address as the keyed pseudonym the network edge
     * that minted their party token put on it (`deriveSourceRef`), never the address. A visitor opens
     * a new party at will and cannot open a new source, so the anonymous write limit is counted by
     * this. Present only beside the party pair, and absent when the party is its own source (a phone
     * number). Provenance: it decides how much is admitted, never what.
     */
    readonly source_ref?: string;
    /**
     * Locale via the resolution chain (`?locale=` → JWT claim → canonical), resolved at
     * the HTTP edge and carried here so server-RENDERED text reaches the actor in
     * their language. Today that is the confirm-guard prompt: a paused write asks
     * a human to consent, and asking in a language they did not choose is the one
     * place a missing locale changes meaning rather than polish.
     *
     * PRESENTATION ONLY — never an authorization or identity input. It is
     * deliberately absent from the confirmation-token digest: a retry that merely
     * switches language is the same consent for the same write, so binding it
     * would invalidate a token for a cosmetic change.
     *
     * Optional because a headless actor (`system`, the flow runner) has no locale;
     * those callers fall back to the canonical locale, which is the honest answer
     * rather than a guessed one.
     */
    readonly locale?: Locale;
    /**
     * WHO A RUN IS ON BEHALF OF, when that is not the actor. A flow started by a
     * `system.event` rule — a completion cascade — runs as the automation actor, so its actor no
     * longer names the human whose write started the chain. This carries that human's raw identity
     * through the cascade, so a request the run raises can record who originated it.
     *
     * PROVENANCE ONLY — never an authorization input. The run authorizes as its actor (or its
     * `assumed_role`) exactly as before; nothing reads this to grant anything. Absent ⇒ the actor
     * IS the origin.
     */
    readonly origin?: OriginIdentity;
    /**
     * THE UNATTENDED RUN this write belongs to: a `headless` flow, which has nobody present
     * to answer a `confirm` guard. Present ⇒ a guard that would ask this actor raises a held-write
     * approval request instead of a challenge, linked to the run, and the run waits on it. Set ONLY
     * by the flow engine, over the trusted transport, as `assumed_role` is: an HTTP caller can never
     * carry it. Absent ⇒ the caller is present, and is asked.
     *
     * Not an authorization input either: it changes WHO IS ASKED (a decider, later, instead of the
     * actor, now), never what the actor may write.
     */
    readonly unattended_run?: UnattendedRun;
    /**
     * THE FLOW RUN this call's results flow into: the instance whose step makes the call, attended
     * or not. A run's state is sealed under the run's own key (ADR-0153 D4), so before a read made
     * for it opens a record's `personal` values, the record's subject is LINKED to that key, and an
     * erasure of the subject destroys the run's key with it. Set ONLY by the flow engine,
     * over the trusted transport, as `unattended_run` is: an HTTP caller can never carry it.
     * Absent ⇒ the values reach the caller and no run.
     *
     * Not an authorization input: it decides which key a read links, never what may be read.
     */
    readonly run_instance_id?: string;
    /**
     * THE STEP of that run making this call. Every verdict of the call names the run and the step, so
     * whether a confirmed step's write committed can be read from the decisions chain when the run
     * that made it could not say. Set ONLY by the flow engine, over the trusted transport, as
     * `run_instance_id` is: an HTTP caller can never carry it.
     *
     * Not an authorization input: it is evidence of whose write it was, never what may be written.
     */
    readonly run_step?: string;
    /**
     * THE CONVERSATION SESSION this call's results flow into: the turn dispatching it can render them
     * in text sealed under the session's own key (ADR-0153 Amendment 5), so a read made for it
     * links the record's subject to that key as a read for a run does. Set ONLY by the conversation, over
     * the trusted transport, as `run_instance_id` is: an HTTP caller can never carry it.
     *
     * Not an authorization input: it decides which key a read links, never what may be read.
     */
    readonly conversation_session?: string;
    /**
     * THE CONVERSATION'S HOLD on this write. `stashes`: a turn dispatched it, so a challenge
     * the gate raises will be stashed, and answers what the stash must be sealed under. `replays`:
     * the write is the one a hold keeps, which the gate reads from the hold's own row, bound to this
     * hold, its session and its actor. It names the row and never a subject reference, which does
     * not leave the server. Set ONLY by the conversation, over the trusted transport, as
     * `unattended_run` is: an HTTP caller can never carry it.
     *
     * Not an authorization input: it decides which key a create takes, never what may be written.
     */
    readonly conversation_hold?: ConversationHold;
}

/**
 * What a session holds a write for: a person's confirmation, or a prerequisite they must finish first.
 * What another person is waited for is an approval request, not a hold.
 */
export type ConversationHoldKind = 'confirmation' | 'prerequisite';

/** One hold of one session: at most one of each kind, addressed by the id minted with it. */
export interface ConversationHoldAddress {
    readonly session_key: string;
    readonly hold_kind: ConversationHoldKind;
    readonly hold_id: string;
}

export type ConversationHold =
    | { readonly kind: 'stashes' }
    | ({ readonly kind: 'replays' } & ConversationHoldAddress);

/** The hold a tool call carries, or `undefined` when what arrived is not one. */
export function conversationHoldOf(value: unknown): ConversationHold | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const v = value as Record<string, unknown>;
    if (v.kind === 'stashes') return { kind: 'stashes' };
    if (v.kind !== 'replays' || typeof v.session_key !== 'string' || v.session_key.length === 0
        || (v.hold_kind !== 'confirmation' && v.hold_kind !== 'prerequisite')
        || typeof v.hold_id !== 'string' || v.hold_id.length === 0) {
        return undefined;
    }
    return { kind: 'replays', session_key: v.session_key, hold_kind: v.hold_kind, hold_id: v.hold_id };
}

/** The slot prefix of a confirmation a client's write raised: no conversation's session key begins with it. */
export const CLIENT_CONFIRMATION_SLOT_PREFIX = 'client-confirmation/';

/**
 * Where the confirmation a client's write raised is held. A client acting for a person has no session, and the ledger
 * holds one write per slot, so the confirmation's own id is its slot: it is a `confirmation` hold of no conversation,
 * and only the person it acts for decides it.
 */
export function clientConfirmationAddress(id: string): ConversationHoldAddress {
    return { session_key: `${CLIENT_CONFIRMATION_SLOT_PREFIX}${id}`, hold_kind: 'confirmation', hold_id: id };
}

/**
 * Whether no one who can consent stands behind `actor`: it is no channel party, and its name
 * is no person's. Every token names a person (`person.<identity_key>`), a party, or an API key
 * (`<name>@api-key`), so on an authenticated surface this is an API key: it holds roles to act as a
 * machine, and its consent would be the agent consenting to itself. A party is a person whose
 * `user_name` is `anonymous`, and is asked. An in-process name that is neither, a system actor, can
 * consent no better, so it reads the same, and nothing fails open on a fourth kind of identity.
 *
 * The one predicate for "this actor cannot consent": the floor reads it to hold such a write for a
 * person rather than hand it a token.
 */
export function isMachineIdentity(actor: { readonly user_name: string; readonly party_ref?: string }): boolean {
    return actor.party_ref === undefined && !isPersonIdentity(actor.user_name);
}

/**
 * What a stash of a write must be sealed under, as the floor derives it from the write it challenged:
 * the composite path of each record the write creates of a `data_subject` entity, whose subject the
 * hold mints (or `#person-name`, for a key the hold mints only to seal a person's name), and each
 * existing record whose subject a `personal` value in the write belongs to.
 * Names and ids, never a value, because it crosses the tool boundary back to the conversation.
 */
export interface HeldWritePlan {
    readonly mints: readonly string[];
    readonly subjects: ReadonlyArray<{ readonly entity_name: string; readonly record_id: number }>;
}

/** The plan a tool result carries, or `undefined` when what arrived is not one. */
export function heldWritePlanOf(value: unknown): HeldWritePlan | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const { mints, subjects } = value as Record<string, unknown>;
    if (!Array.isArray(mints) || !mints.every((m) => typeof m === 'string')) return undefined;
    if (!Array.isArray(subjects)) return undefined;
    const parsed: Array<{ entity_name: string; record_id: number }> = [];
    for (const subject of subjects as unknown[]) {
        if (subject === null || typeof subject !== 'object') return undefined;
        const { entity_name: entityName, record_id: recordId } = subject as Record<string, unknown>;
        if (typeof entityName !== 'string' || typeof recordId !== 'number') return undefined;
        parsed.push({ entity_name: entityName, record_id: recordId });
    }
    return {
        mints: mints as string[],
        subjects: parsed,
    };
}

/**
 * Nobody present can consent to this write, and it is carrying out what an approver approved, or is held for one. Two
 * shapes, one meaning: a flow's run (`flow_instance_id`), which waits on the request it raised and carries the write out
 * on resume, and the engine's own carry-out of a write held for another person that no run waits on, as the
 * person, key or client that asked, which names only the request it carries out.
 *
 * When it is carrying out a write an approver approved, `approved_request_id` is that request: the seam admits the write
 * only as that request holds it.
 */
export type UnattendedRun =
    | { readonly flow_instance_id: string; readonly approved_request_id?: string }
    | { readonly flow_instance_id?: undefined; readonly approved_request_id: string };

/** An `UnattendedRun` read defensively off the transport; `undefined` when absent or malformed. */
export function unattendedRunOf(value: unknown): UnattendedRun | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const v = value as Record<string, unknown>;
    const run = v.flow_instance_id;
    const approved = v.approved_request_id;
    if (approved !== undefined && (typeof approved !== 'string' || approved.length === 0)) return undefined;
    if (run === undefined) return typeof approved === 'string' ? { approved_request_id: approved } : undefined;
    if (typeof run !== 'string' || run.length === 0) return undefined;
    return typeof approved === 'string' ? { flow_instance_id: run, approved_request_id: approved } : { flow_instance_id: run };
}

/**
 * The raw identity of the actor whose write started a chain of work: the claims a
 * `UserContext` carries, without anything that authorizes. A channel party is `user_name`
 * `anonymous` with its `(party_ref, channel_name)` pair (both-or-neither, as on the token).
 */
export interface OriginIdentity {
    readonly user_name: string;
    readonly channel_name?: string;
    readonly party_ref?: string;
}

/**
 * The `trigger_data` key under which a flow run records the origin it was STARTED for, when that is
 * not its actor. Written by the flow start, read by the resume and by flow completion — one
 * constant, so the three cannot drift.
 */
export const TRIGGER_ORIGIN_KEY = '__origin' as const;

/**
 * The `trigger_data` key under which a definer-rights start records the triggering actor and the
 * role it assumed. Written by the flow start and read back by every resume of the run, so a run
 * that started as a declared role resumes as that role and not as its triggering actor.
 */
export const TRIGGER_PROVENANCE_KEY = '__provenance' as const;

/**
 * The `trigger_data` key under which a cascade-triggered flow start records its cascade context
 * (ADR-0120 §7). Written by the flow start and read by flow completion, which bounds the cascade
 * its ending may start.
 */
export const TRIGGER_CASCADE_KEY = '__cascade' as const;

/**
 * Every key of a run's CONTEXT: who it is on behalf of, the role it assumed, its cascade — names
 * and ids, never a value its start copied. The context is the part of `trigger_data` a run's
 * instance keeps in the clear; everything else its start carried is sealed under the run's key
 * (ADR-0153 D4), so a key outside this list cannot be written as context.
 */
export const RUN_CONTEXT_KEYS = [TRIGGER_ORIGIN_KEY, TRIGGER_PROVENANCE_KEY, TRIGGER_CASCADE_KEY] as const;

export type RunContextKey = typeof RUN_CONTEXT_KEYS[number];

/** A run's context: names and ids, kept in the clear. */
export type RunContext = Readonly<Partial<Record<RunContextKey, unknown>>>;

/**
 * What started a run, as its instance is written with it: its context, and the values its start
 * carried — a rule's payload, a conversation's message — which are sealed under the run's key.
 */
export interface RunTrigger {
    readonly context: RunContext;
    readonly values: Readonly<Record<string, unknown>>;
}

/** The role a run was started as, read off its stored `trigger_data`; `undefined` when none. */
export function assumedRoleOf(run: { readonly trigger_data?: Record<string, unknown> | undefined }): string | undefined {
    const provenance = run.trigger_data?.[TRIGGER_PROVENANCE_KEY];
    if (provenance === null || typeof provenance !== 'object') return undefined;
    const role = (provenance as Record<string, unknown>).assumed_role;
    return typeof role === 'string' && role.length > 0 ? role : undefined;
}

/** An `OriginIdentity` read defensively off stored JSON; `undefined` when absent or malformed. */
export function originIdentityOf(value: unknown): OriginIdentity | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const v = value as Record<string, unknown>;
    if (typeof v.user_name !== 'string' || v.user_name.length === 0) return undefined;
    const party = typeof v.party_ref === 'string' && typeof v.channel_name === 'string';
    return party
        ? { user_name: v.user_name, party_ref: v.party_ref as string, channel_name: v.channel_name as string }
        : { user_name: v.user_name };
}

/**
 * WHO A FLOW RUN IS ON BEHALF OF: the origin its start recorded, else its own actor with the
 * party pair it owns. A run started by a record write needs no recorded origin — its actor IS the
 * human; a run started by a completion cascade runs as the automation actor, and its recorded
 * origin is the human the chain began with.
 */
export function runOriginOf(run: {
    readonly trigger_data?: Record<string, unknown> | undefined;
    readonly actor: string;
    readonly party_ref?: string | null | undefined;
    readonly channel_name?: string | null | undefined;
}): OriginIdentity {
    const recorded = originIdentityOf(run.trigger_data?.[TRIGGER_ORIGIN_KEY]);
    if (recorded) return recorded;
    return typeof run.party_ref === 'string' && typeof run.channel_name === 'string'
        ? { user_name: run.actor, party_ref: run.party_ref, channel_name: run.channel_name }
        : { user_name: run.actor };
}

/**
 * One normalized principal, for comparing WHO did two things (four-eyes). A verified channel
 * binding resolves to its bound user, because that party acts with the user's roles and is that
 * user; an unbound party is its `(party_ref, channel_name)` pair, because every party's `user_name`
 * is the constant `anonymous`; anyone else is their `user_name`.
 */
export type ApprovalPrincipal =
    | { readonly kind: 'user'; readonly user_name: string }
    | { readonly kind: 'party'; readonly party_ref: string; readonly channel_name: string };

/** Whether two principals are the same one. */
export function samePrincipal(a: ApprovalPrincipal, b: ApprovalPrincipal): boolean {
    if (a.kind === 'user' && b.kind === 'user') return a.user_name === b.user_name;
    if (a.kind === 'party' && b.kind === 'party') return a.party_ref === b.party_ref && a.channel_name === b.channel_name;
    return false;
}

/**
 * THROUGH WHAT a person's decision reached the system — a consent to a confirmation challenge, or an
 * approval request's approval or rejection (`regulatory.md` §3). One vocabulary for every chain that
 * records a decision, so a verifier reads the surface of each the same way:
 *
 * - `decision_endpoint` — a structured decision sent to the runtime's API, under the decider's own token;
 * - `code_reply` — a confirmation code typed into the conversation, which only a confirmation takes;
 * - `channel_action` — a channel's structured action bound to the decision (a button press), under the
 *   token the channel minted for the pressing party.
 */
export type DecisionVia = 'decision_endpoint' | 'code_reply' | 'channel_action';

/**
 * The surface a decision is chained with: how it arrived and, when a channel carried it, the channel and the
 * party pseudonym it came from (a pseudonym may ride a chain, `channels.md` §6).
 */
export interface DecisionSurface {
    readonly via: DecisionVia;
    readonly channel_name?: string;
    readonly party_ref?: string;
}

/** The surface as the keys a decision's chained payload carries it in: `channel_name`, `party_ref` and `via`. */
export function decisionSurfaceRecordOf(surface: DecisionSurface): Readonly<Record<string, string>> {
    return {
        ...(surface.channel_name !== undefined ? { channel_name: surface.channel_name } : {}),
        ...(surface.party_ref !== undefined ? { party_ref: surface.party_ref } : {}),
        via: surface.via,
    };
}

// ============================================================================
// ROLE & USER-ROLE ENTITIES
// ============================================================================

export interface RoleRecord {
    readonly tenant_name: string;
    readonly name: string;
    /**
     * Who produced this role (`domain/provenance/producer-rule.ts`): the tenant's own, a capability's contribution
     * (`payments`), or the platform's (the owner's role, the plan-seeded envelope). NOT authorable: the database
     * sets it from the writer's identity.
     */
    readonly producer: Producer;
    // i18n replaces label/description
    readonly i18n: LocalizedContent;
    readonly auto_assign: boolean;
    /** A `flow` effect may start a flow `as_role` this role only when this is true, as STORED. */
    readonly assumable: boolean;
    readonly is_active: boolean;
    readonly created_at: Date;
    readonly updated_at: Date;
}
