// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Permission domain types
 *
 * Types for RBAC, policies, roles, and user assignments.
 */

import { isPersonIdentity } from '@zarel-ai/core';

import type { Locale } from '../../parser/locale.js';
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
// `availability` likewise: the authority over the free-times read, which no tool performs.
export const POLICY_ACTIONS = ['create', 'read', 'update', 'delete', 'list', 'import', 'export', 'assign_owner', 'sync', 'availability'] as const;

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
 * The verbs a bare `<entity>.<verb>` record intent can carry — the five the runtime dispatcher
 * routes. A subset of {@link PolicyAction}: `import`/`export` are grantable but have no record
 * intent form.
 */
export type RecordOperationVerb = 'create' | 'read' | 'update' | 'delete' | 'list';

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
    readonly ip_address?: string;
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
 * `direct_challenge` is the write an external MCP client's call raised a challenge on: no
 * session asked it, so it is held on the same ledger under a slot of its own ({@link directChallengeAddress}).
 */
export type ConversationHoldKind = 'confirmation' | 'prerequisite' | 'direct_challenge';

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
        || (v.hold_kind !== 'confirmation' && v.hold_kind !== 'prerequisite' && v.hold_kind !== 'direct_challenge')
        || typeof v.hold_id !== 'string' || v.hold_id.length === 0) {
        return undefined;
    }
    return { kind: 'replays', session_key: v.session_key, hold_kind: v.hold_kind, hold_id: v.hold_id };
}

/**
 * Where a challenge raised on the direct transport is held. A client there has no session, and the
 * ledger holds one write per slot, so the challenge's own id is its slot.
 */
export function directChallengeAddress(id: string): ConversationHoldAddress {
    return { session_key: `direct/${id}`, hold_kind: 'direct_challenge', hold_id: id };
}

/**
 * What a held direct challenge says in the clear: whom it may be decided by, which the store
 * asks before it opens a write, and the version the challenge cites. A role name and a party
 * pseudonym, and no value of the write.
 */
export interface DirectChallengeTerms {
    /** Each guard's approvers (the roles granted `approve` on it): someone else decides only by holding one of EVERY guard's. */
    readonly guard_approver_roles: ReadonlyArray<readonly string[]>;
    /** How many distinct deciders each guard needs, in the order of `guard_approver_roles` (its `approval.quorum`, {@link quorumOf}). */
    readonly guard_quorums: readonly number[];
    /**
     * A guard asks OTHERS to sign (`approved_by: others`): the person the write acts for never decides it, alone or
     * as one of the signers (four-eyes), whoever they are and however they were present.
     */
    readonly signed_by_others?: true;
    readonly channel_name?: string;
    readonly party_ref?: string;
    readonly policy_version: string;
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
 * person rather than hand it a token, and {@link mayDecideDirectChallenge} to refuse its decision.
 */
export function isMachineIdentity(actor: { readonly user_name: string; readonly party_ref?: string }): boolean {
    return actor.party_ref === undefined && !isPersonIdentity(actor.user_name);
}

/**
 * Whether `decider` may decide a direct challenge held for `actor`. The person the write acts for may.
 * Anyone else only as the guards' approvers say, holding one of every guard's. Neither is open to
 * an identity that is no person: an API key holds roles to act as a machine, and a machine's decision
 * is the agent consenting to itself (`regulatory`). A party token's `user_name` is `anonymous` for every
 * visitor, so a party is its pair.
 */
export function mayDecideDirectChallenge(
    held: { readonly actor: string; readonly terms: DirectChallengeTerms },
    decider: DirectChallengeDecider,
): boolean {
    const alone = decidesAlone(held, decider);
    if (alone !== false) return alone ?? false;
    return held.terms.guard_approver_roles.length > 0 && heldGuardsOf(held.terms, [decider]).every(({ holders }) => holders.length > 0);
}

/** Someone who decides, as `mayDecideDirectChallenge` reads them. */
export interface DirectChallengeDecider {
    readonly user_name: string;
    readonly channel_name?: string;
    readonly party_ref?: string;
    readonly roles: readonly string[];
}

/**
 * Whether `decider` decides the hold by themselves: the party whose pair it is held for, or the person
 * the write acts for (`true`); an identity that cannot decide it at all (`undefined`); anyone else is
 * judged by the guards' roles (`false`).
 */
function decidesAlone(held: { readonly actor: string; readonly terms: DirectChallengeTerms }, decider: DirectChallengeDecider): boolean | undefined {
    const { terms } = held;
    const isTheParty = terms.party_ref !== undefined && decider.party_ref === terms.party_ref && decider.channel_name === terms.channel_name;
    // A check asking `others` is signed by someone else: the party it was held for never decides it, however they were present.
    if (terms.party_ref !== undefined && terms.signed_by_others !== true) return isTheParty ? true : undefined;
    if (isTheParty || decider.party_ref !== undefined || isMachineIdentity(decider)) return undefined;
    if (terms.signed_by_others === true) return decider.user_name === held.actor ? undefined : false;
    return decider.user_name === held.actor ? true : false;
}

/** Each guard with the DISTINCT deciders of `deciders` that hold one of its roles. */
function heldGuardsOf(terms: DirectChallengeTerms, deciders: readonly DirectChallengeDecider[]): ReadonlyArray<{ readonly holders: readonly string[]; readonly quorum: number }> {
    return terms.guard_approver_roles.map((roles, index) => ({
        holders: [...new Set(deciders.filter((d) => roles.some((role) => d.roles.includes(role))).map((d) => d.user_name))],
        // A guard with no stated quorum is one nobody can satisfy, never a quorum of 1: the first decider would carry the write out.
        quorum: terms.guard_quorums[index] ?? Number.POSITIVE_INFINITY,
    }));
}

/**
 * Whether the approvals given decide the challenge: one of them is from someone who decides it
 * alone, or EVERY guard has its `quorum` of distinct deciders holding one of its roles. One decider
 * holding the roles of two guards counts for each; the same decider twice counts once. It is the count
 * a headless hold's request makes (`approvalsRequiredOf`), over the challenge's own approvals.
 */
export function directChallengeIsDecided(
    held: { readonly actor: string; readonly terms: DirectChallengeTerms },
    approvals: readonly DirectChallengeDecider[],
): boolean {
    if (approvals.some((approval) => decidesAlone(held, approval) === true)) return true;
    if (held.terms.guard_approver_roles.length === 0) return false;
    const eligible = approvals.filter((approval) => decidesAlone(held, approval) === false);
    return heldGuardsOf(held.terms, eligible).every(({ holders, quorum }) => holders.length >= quorum);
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
    /** Each fired guard's approvers, as the floor read them: who else a direct challenge may be decided by. */
    readonly guard_approver_roles?: ReadonlyArray<readonly string[]>;
    /** Each fired guard's quorum, in the same order. */
    readonly guard_quorums?: readonly number[];
    /** The strictest `approval.timeout_seconds` among them: a direct challenge's hold ends that long after it is raised, if the token has not expired first. */
    readonly hold_timeout_seconds?: number;
}

/** The plan a tool result carries, or `undefined` when what arrived is not one. */
export function heldWritePlanOf(value: unknown): HeldWritePlan | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const { mints, subjects, guard_approver_roles: guardApproverRoles, guard_quorums: guardQuorums, hold_timeout_seconds: holdTimeoutSeconds } = value as Record<string, unknown>;
    if (holdTimeoutSeconds !== undefined && !(typeof holdTimeoutSeconds === 'number' && Number.isInteger(holdTimeoutSeconds) && holdTimeoutSeconds >= 1)) return undefined;
    if (guardQuorums !== undefined && !(Array.isArray(guardQuorums)
        && guardQuorums.every((q) => typeof q === 'number' && Number.isInteger(q) && q >= 1))) return undefined;
    if (guardApproverRoles !== undefined && !(Array.isArray(guardApproverRoles)
        && guardApproverRoles.every((roles) => Array.isArray(roles) && roles.every((role) => typeof role === 'string')))) return undefined;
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
        ...(guardApproverRoles !== undefined ? { guard_approver_roles: guardApproverRoles as string[][] } : {}),
        ...(guardQuorums !== undefined ? { guard_quorums: guardQuorums as number[] } : {}),
        ...(holdTimeoutSeconds !== undefined ? { hold_timeout_seconds: holdTimeoutSeconds } : {}),
    };
}

/**
 * the unattended run a write belongs to, and, when the run is carrying out a write an
 * approver approved, which request that is: the seam admits the write only as that request holds it.
 */
export interface UnattendedRun {
    readonly flow_instance_id: string;
    readonly approved_request_id?: string;
}

/** An `UnattendedRun` read defensively off the transport; `undefined` when absent or malformed. */
export function unattendedRunOf(value: unknown): UnattendedRun | undefined {
    if (value === null || typeof value !== 'object') return undefined;
    const v = value as Record<string, unknown>;
    if (typeof v.flow_instance_id !== 'string' || v.flow_instance_id.length === 0) return undefined;
    if (v.approved_request_id !== undefined && (typeof v.approved_request_id !== 'string' || v.approved_request_id.length === 0)) {
        return undefined;
    }
    return typeof v.approved_request_id === 'string'
        ? { flow_instance_id: v.flow_instance_id, approved_request_id: v.approved_request_id }
        : { flow_instance_id: v.flow_instance_id };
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

// ============================================================================
// ROLE & USER-ROLE ENTITIES
// ============================================================================

export interface RoleRecord {
    readonly tenant_name: string;
    readonly name: string;
    /**
     * Whose declaration this is — `true` for a row the product owns, such as
     * the plan-seeded owner role, `false` for the tenant's own.
     *
     * The column was always on `contract.roles`; what was missing is that no READ
     * carried it, so the admin surface could not tell a tenant operator which roles
     * are theirs to edit. It found out the way the database says it — by attempting a
     * write and having it silently affect nothing. Mirrors `ContractEntity.is_system`,
     * and is likewise NOT authorable: the writer's identity sets it.
     */
    readonly is_system: boolean;
    /**
     * Whether this is the tenant's OWNER role — the plan-seeded envelope. Always `false`
     * unless `is_system`: a role a capability contributes is the product's too, and is not the
     * owner's. Set only by the platform's own writer, never authorable.
     */
    readonly is_owner: boolean;
    // i18n replaces label/description
    readonly i18n: LocalizedContent;
    readonly auto_assign: boolean;
    /** A `flow` effect may start a flow `as_role` this role only when this is true, as STORED. */
    readonly assumable: boolean;
    readonly is_active: boolean;
    readonly created_at: Date;
    readonly updated_at: Date;
}
