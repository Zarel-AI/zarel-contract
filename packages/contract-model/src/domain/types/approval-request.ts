// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno

/**
 * The approval-request status vocabulary, declared ONCE.
 *
 * Maps to `runtime."approval_requests".status`.
 *
 * ══ WHAT WENT WRONG ══
 *
 * The union was declared in `data-access` and RE-declared, member for member, in `state-machine`,
 * in `trace-repository`, in `runtime-feedback-service`, in the route's runtime filter list, in the
 * DDL `CHECK` and in the published OpenAPI enum. Nothing compared the copies.
 *
 * And the seam that carries a status to the code that ACTS on one threw the union away:
 * `ResolvedTransitionSnapshot.status` was `string`, so the three readers waiting on a request
 * could not switch on it and spelled two members by hand instead —
 *
 *     resolution.status === 'approved' || resolution.status === 'rejected'
 *
 * — twice in `resume-operation.ts` and once as a `whereIn` in the resume sweep. A member added to
 * the union compiled everywhere and was silently absent from all three: a request in that member
 * would be indistinguishable from `pending`, and a run waiting on it would hold forever.
 *
 * ══ `expired`, REMOVED AND THEN ADDED BACK ══
 *
 * `expired` was in every one of those seven spellings and was a FICTION when it was removed: no
 * column supported it, nothing wrote it, and every reader treated it as `pending`, so a run waiting
 * on an "expired" request waited for a decision that, by the status's own meaning, was never coming.
 * The removal said the member would come back HERE when expiry had a mechanism.
 *
 * It has one now: a transition declares `timeout_seconds`, the raise stamps `expires_at`, a
 * decision past it is refused and closes the request `expired` in the same write, and the one
 * clock closes the ones nobody tried to decide. Its disposition is `abandon` — the request will not
 * be granted — so a waiting run ends instead of holding.
 */

/**
 * Declared as a list first and narrowed to the union, so the runtime value and the type are ONE
 * object rather than two spellings that a `satisfies` witness has to keep in step.
 */
export const APPROVAL_REQUEST_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'superseded', 'run_ended'] as const;

export type ApprovalRequestStatus = typeof APPROVAL_REQUEST_STATUSES[number];

/**
 * What a status means to anything WAITING on the request — a paused flow run, the resume sweep.
 *
 *   · `awaiting` — nobody has decided; a waiter holds.
 *   · `proceed`  — the request was granted; a waiter continues on that decision.
 *   · `abandon`  — the request will not be granted (rejected, or past its deadline), or what it
 *                  granted no longer matches the record (`superseded`), or the run that raised it
 *                  ended while nobody had decided it (`run_ended`); a waiter ends without
 *                  proceeding.
 */
export type ApprovalRequestDisposition = 'awaiting' | 'proceed' | 'abandon';

/**
 * TOTAL over the union, by a `switch` with no `default`. That is the whole mechanism: under
 * `strict`, a member with no arm makes this function fall off its end, and a declared return type
 * that does not include `undefined` turns that into a compile error at the DECLARATION rather than
 * a silent omission at each of the three readers.
 *
 * A `default` arm would defeat it — every new member would take the fallback and nothing would go
 * red — which is why there is none, and why callers must pass a `ApprovalRequestStatus` rather
 * than a `string`.
 */
export const approvalRequestDisposition = (
    status: ApprovalRequestStatus,
): ApprovalRequestDisposition => {
    switch (status) {
    case 'pending': return 'awaiting';
    case 'approved': return 'proceed';
    case 'rejected': return 'abandon';
    case 'expired': return 'abandon';
    case 'superseded': return 'abandon';
    case 'run_ended': return 'abandon';
    }
};

/**
 * The statuses a waiter ACTS on, DERIVED from the disposition rather than listed beside it — this
 * is the set the resume sweep joins on, and listing it by hand is the defect this module fixes.
 */
export const RESOLVED_APPROVAL_REQUEST_STATUSES: readonly ApprovalRequestStatus[] =
    Object.freeze(APPROVAL_REQUEST_STATUSES.filter(
        (status) => approvalRequestDisposition(status) !== 'awaiting',
    ));

/** Narrows an unvalidated string — a DB row, a query parameter — to the vocabulary. */
export const isApprovalRequestStatus = (value: unknown): value is ApprovalRequestStatus =>
    typeof value === 'string' && (APPROVAL_REQUEST_STATUSES as readonly string[]).includes(value);

/**
 * THE BOUNDARY, and it THROWS rather than defaulting.
 *
 * Three mappers turn a `status` column into this union, and all three did it with an unchecked
 * `as`. That cast was the one place the vocabulary could be entered from outside, and it made the
 * fail direction WRONG: {@link approvalRequestDisposition} is total over the union, so a value
 * outside it returns `undefined` at runtime — and `undefined !== 'awaiting'` puts the HITL resume
 * block inside its acting branch, where not being `'abandon'` means it synthesises an APPROVAL.
 * The hand-spelled predicate that block replaced (`=== 'approved' || === 'rejected'`) failed
 * CLOSED on the same value, so the refactor moved the direction; this is where it is moved back.
 *
 * It lives here, beside the vocabulary, because it is one obligation and there are three mappers:
 * this repository has already paid twice for a fix that landed on one of them.
 *
 * Unreachable on a fresh database — the column's CHECK admits exactly this vocabulary — and stated
 * as the belt it is. Neither the CHECK nor this is asked to be the other.
 */
export const approvalRequestStatusOf = (raw: unknown): ApprovalRequestStatus => {
    if (!isApprovalRequestStatus(raw)) {
        throw new Error(
            `runtime."approval_requests".status holds ${JSON.stringify(raw)}, which is `
            + 'not a member of the declared vocabulary. The column CHECK should make this '
            + 'unreachable; if it is reached, the DDL and @zarel-ai/contract-model have drifted.',
        );
    }
    return raw;
};

/**
 * WHAT A REQUEST HOLDS, declared once, beside the statuses, and bound to the DDL's
 * `kind` CHECK by `lint-an-approval-request-vocabulary-is-declared-once`.
 *
 *   · `transition` — a transition an actor may not take alone: decided, it moves the record's state.
 *   · `write`      — a create, update or delete a run held because a `confirm` guard asked a
 *                    human and nobody was present to answer. Decided, it is the consent the run
 *                    carries out on resume.
 *   · `role_assignment` — a grant of a role that would make its holder an approver of a contract
 *                    section, held for that section's current approvers: whoever may assign roles
 *                    cannot otherwise empty four-eyes without publishing anything. Approved, the
 *                    grant is made in the decision's own transaction.
 *   · `tool_outcome` — a headless step's external tool call that may have left and whose outcome
 *                    nobody knows: the directive that holds it settled by a person's word —
 *                    it happened, with this answer, or it did not — for the roles the tool names
 *                    (`resolve_roles`). No run waits on it: the run went on at its `on_unknown` step.
 *   · `tool_call`  — a headless step's external tool call a `confirm` guard held because nobody was
 *                    present to answer: the directive holds the call and its arguments, a
 *                    decision is the consent the run carries out once, and the run waits on it.
 */
export const APPROVAL_REQUEST_KINDS = ['transition', 'write', 'role_assignment', 'tool_outcome', 'tool_call'] as const;
export type ApprovalRequestKind = typeof APPROVAL_REQUEST_KINDS[number];

/** The verbs a `write` request can hold — the write floor's three, and nothing else. */
export const APPROVAL_WRITE_VERBS = ['create', 'update', 'delete'] as const;
export type ApprovalWriteVerb = typeof APPROVAL_WRITE_VERBS[number];

/** Narrows an unvalidated string to the kind vocabulary. */
export const isApprovalRequestKind = (value: unknown): value is ApprovalRequestKind =>
    typeof value === 'string' && (APPROVAL_REQUEST_KINDS as readonly string[]).includes(value);

/** The boundary for a stored `kind`, throwing for the reason {@link approvalRequestStatusOf} does. */
export const approvalRequestKindOf = (raw: unknown): ApprovalRequestKind => {
    if (!isApprovalRequestKind(raw)) {
        throw new Error(
            `runtime.approval_requests.kind holds ${JSON.stringify(raw)}, which is not a member of the `
            + 'declared vocabulary. The column CHECK should make this unreachable; if it is reached, '
            + 'the DDL and @zarel-ai/contract-model have drifted.',
        );
    }
    return raw;
};

/**
 * What an `approval.requested` webhook may carry, declared ONCE: the keys its `payload.include`
 * may name, which the publish validator holds every such rule to, the producer fills, and the
 * published document lists.
 *
 * - `approval_request_id` — the request, for the decision link and the decision API.
 * - `id` — the record's id, as on every other rule kind.
 * - `entity`, `field`, `from`, `to` — the transition asked for.
 * - `required_roles` — who may decide it. Roles, never people: the subscriber routes them.
 * - `link` — an authenticated dashboard page for this one request. It is NOT a credential: opening
 *   it requires a session, and a request id grants nothing.
 * - `reminder` — which re-announcement of a still-pending request this is (1, 2, …), absent on
 *   the raise itself, so a subscriber can tell the first notice from a reminder.
 */
const APPROVAL_REQUEST_KEYS = [
    'approval_request_id', 'id', 'entity', 'field', 'from', 'to', 'required_roles', 'link',
] as const;
export const APPROVAL_REQUESTED_PAYLOAD_KEYS = [...APPROVAL_REQUEST_KEYS, 'reminder'] as const;

/**
 * What an `approval.expired` webhook may carry: the request as it was asked for, plus
 * `expired_at`, the deadline it passed undecided. No decider — nobody decided it — and no
 * `reminder`, which belongs to the pending request's announcements.
 */
export const APPROVAL_EXPIRED_PAYLOAD_KEYS = [...APPROVAL_REQUEST_KEYS, 'expired_at'] as const;

/**
 * A WRITE request's vocabulary, the counterpart of the transition keys above for a rule that
 * selects by `verb`: no `field`, `from` or `to`, because a write is not a transition.
 *
 * - `verb` — the held write's verb.
 * - `guards` — the `confirm` guards that asked for a human, each `{ name, deciders }`: approving
 *   needs one of every guard's `deciders`; `required_roles` is their union, who may see and reject it.
 * - `id` — the record's id. NOT on a `create`, which has no record yet: the publish validator
 *   refuses it there ({@link approvalRulePayloadKeys}).
 */
const APPROVAL_WRITE_REQUEST_KEYS = [
    'approval_request_id', 'id', 'entity', 'verb', 'guards', 'required_roles', 'link',
] as const;

/** The rule kinds about one pending approval. */
export const APPROVAL_RULE_KINDS = ['approval.requested', 'approval.expired'] as const;
export type ApprovalRuleKind = typeof APPROVAL_RULE_KINDS[number];

/**
 * The closed `payload.include` vocabulary of an approval rule, by its kind AND its selector:
 * a `field` selector reaches transition requests, a `verb` selector reaches write requests, and
 * each carries only what its requests have. One function, so the validator that refuses a key and
 * the producer that fills it cannot read two lists.
 */
export function approvalRulePayloadKeys(
    kind: ApprovalRuleKind,
    selector: { readonly kind: 'transition' } | { readonly kind: 'write'; readonly verb: ApprovalWriteVerb },
): readonly string[] {
    if (selector.kind === 'transition') {
        return kind === 'approval.requested' ? APPROVAL_REQUESTED_PAYLOAD_KEYS : APPROVAL_EXPIRED_PAYLOAD_KEYS;
    }
    const base = APPROVAL_WRITE_REQUEST_KEYS.filter((key) => key !== 'id' || selector.verb !== 'create');
    return kind === 'approval.requested' ? [...base, 'reminder'] : [...base, 'expired_at'];
}

/** One `confirm` guard a held write fired, with the roles that decide it. */
export interface GuardDeciders {
    readonly guard: string;
    readonly deciders: readonly string[];
    /** How many distinct deciders this guard needs; absent = 1. */
    readonly quorum?: number;
}

/**
 * The contract element whose words a held write's guard reads by: an entity check, or a
 * state-machine transition. A held write's guards are only these two — an external tool's check holds no
 * write, since no role is declared to decide it.
 */
export const HELD_GUARD_ELEMENTS = ['check', 'transition'] as const;
export type HeldGuardElement = typeof HELD_GUARD_ELEMENTS[number];

/**
 * One guard a held write fired, with where its words are declared: `element` of `entity`, named
 * `guard` — the semantics entry (`elementType`, `elementName`, `subName`) of the guard's prompt.
 * Kept at the raise because the name alone cannot say it: a composite child's check belongs to the
 * child's entity, not the request's, and a check and a transition are two elements.
 */
export interface HeldGuardDeclaration extends GuardDeciders {
    readonly element: HeldGuardElement;
    readonly entity: string;
}

/** A {@link HeldGuardDeclaration} as the raise stores it: with the computed fields it reads. */
export interface HeldGuard extends HeldGuardDeclaration {
    /**
     * The read-strategy computed fields of the held record the guard's expression reads, directly or
     * through another computed field, sorted. Derived once, where the guard is held, from its expression: the
     * record's digest covers each one's value as the raise judged it, so a value that moved while the request
     * waited supersedes it as a stored field that moved does.
     */
    readonly reads: readonly string[];
}

/**
 * The computed fields of the record a held write is about whose values its record digest covers: those its guards declared
 * on that record's entity read. A guard declared on a composite child's entity reads the child's fields, not this record's.
 */
export const heldReadsOf = (guards: readonly HeldGuard[], entityName: string): string[] =>
    [...new Set(guards.filter((g) => g.entity === entityName).flatMap((g) => g.reads))].sort();

/** A held write's guards as every surface outside storage shows them: REST, events, the model. */
export interface PublishedGuard {
    readonly name: string;
    /** A fresh list on every projection, so it fits the wire's mutable array. */
    readonly deciders: string[];
    /** How many distinct deciders the guard needs: its declared `quorum`, 1 when it declares none. */
    readonly quorum: number;
}

/** The one projection from stored to published guards. */
export const publishedGuardsOf = (guards: readonly GuardDeciders[]): PublishedGuard[] =>
    guards.map((g) => ({ name: g.guard, deciders: [...g.deciders], quorum: g.quorum ?? 1 }));

/**
 * A held write's guard with where its words are declared: what evidence read later states, so
 * that any reader — in any language, or a verifier holding the bundle's contract — finds its words.
 */
export interface PublishedDeclaredGuard extends PublishedGuard {
    readonly element: HeldGuardElement;
    readonly entity: string;
}

/** A held write's guards as evidence states them: each with the element and entity it is declared on. */
export const publishedDeclaredGuardsOf = (guards: readonly HeldGuardDeclaration[]): PublishedDeclaredGuard[] =>
    guards.map((g) => ({ name: g.guard, deciders: [...g.deciders], quorum: g.quorum ?? 1, element: g.element, entity: g.entity }));

/** A held write's guard as its approver is shown it: with the words its contract declares, when it declares some. */
export interface PublishedHeldGuard extends PublishedGuard {
    /** The guard's declared prompt in the reader's language; absent when the contract declares none. */
    readonly prompt?: string;
}

/** A held write's guards, each with its prompt as `promptOf` reads it for the reader. */
export const publishedHeldGuardsOf = (
    guards: readonly HeldGuardDeclaration[],
    promptOf: (guard: HeldGuardDeclaration) => string | undefined,
): PublishedHeldGuard[] => guards.map((g) => {
    const prompt = promptOf(g);
    return { name: g.guard, deciders: [...g.deciders], quorum: g.quorum ?? 1, ...(prompt !== undefined ? { prompt } : {}) };
});

/**
 * WHAT ONE REQUEST HOLDS, as both repositories over `runtime.approval_requests` read it.
 * The discriminated half of the row, declared and mapped HERE, once: the table has two readers
 * (data-access answers the read routes, state-machine the decision), and a kind-specific column
 * read by one mapper and not the other is the class their comments already record twice.
 */
export type ApprovalRequestSubject =
    | {
        readonly kind: 'transition';
        /** The entity whose record the transition moves. */
        readonly entity_name: string;
        readonly instance_id: string;
        readonly record_id: number;
        readonly field_name: string;
        readonly current_state: string;
        readonly requested_transition: string;
        /**
         * The governed action its requester named, when one was named. Recorded, never the judge:
         * a transition request is judged by its transition.
         */
        readonly action_name: string | undefined;
    }
    | {
        readonly kind: 'write';
        /** The entity the held write is to. */
        readonly entity_name: string;
        readonly verb: ApprovalWriteVerb;
        /** Absent on a `create`, which has no record yet. */
        readonly record_id: number | undefined;
        /**
         * The write's bound params — exactly what an approved carry-out writes — WITHOUT their
         * `personal` values, which are sealed in {@link sealed_personal}. A reader that shows
         * the params opens them through data-access's `HeldWritePayloads`.
         */
        readonly write_payload: Readonly<Record<string, unknown>>;
        /** The envelopes of the params' `personal` values, one per record, as stored; absent when they hold none. */
        readonly sealed_personal: Readonly<Record<string, unknown>> | undefined;
        /**
         * The subject references minted at the hold, by the composite path of the record each is for
         * — the write's own record by its entity's name, an inline child by its path: each record
         * the carry-out creates of a `data_subject` entity is created under its own. Absent
         * when the write creates none.
         */
        readonly held_subjects: Readonly<Record<string, string>> | undefined;
        readonly write_identity_mac: string;
        /**
         * The guards that asked, each with the roles that decide it: an approver holds one of EVERY
         * guard's. The one list — their names are read off it, never kept beside it.
         */
        readonly guard_deciders: readonly HeldGuard[];
        /** SHA-256 of the record's canonical (data, owner_name) when asked; absent on a `create`. */
        readonly record_digest: string | undefined;
        /** Who will own the created row; set exactly on a `create`. */
        readonly owner_name: string | undefined;
        /** The governed action the held write is, when it named one. */
        readonly action_name: string | undefined;
        readonly carried_out_at: Date | undefined;
        readonly not_carried_out_reason: string | undefined;
    }
    | {
        readonly kind: 'role_assignment';
        /** Who the role would be granted to. */
        readonly assignee_name: string;
        readonly role_name: string;
        /**
         * When the grant would end; absent for a permanent one. Not `expires_at`, which on a request
         * is its deadline: one name for both let the deadline overwrite the grant's end.
         */
        readonly assignment_expires_at: Date | undefined;
        /**
         * Each contract section the role would make its holder an approver of (as `guard`), with the
         * roles that approve it now: an approver holds one of EVERY section's.
         */
        readonly guard_deciders: readonly GuardDeciders[];
        readonly carried_out_at: Date | undefined;
        readonly not_carried_out_reason: string | undefined;
    }
    | {
        readonly kind: 'tool_outcome';
        /** The directive of the call whose outcome is unknown: its namespace, tool, run and step are the directive's. */
        readonly tool_directive_id: string;
        /** The one guard, `resolve_roles`, and the roles that decide it: an approver holds one. */
        readonly guard_deciders: readonly GuardDeciders[];
        readonly carried_out_at: Date | undefined;
        readonly not_carried_out_reason: string | undefined;
    }
    | {
        readonly kind: 'tool_call';
        /** The directive that holds the call and its sealed arguments. */
        readonly tool_directive_id: string;
        /** The `confirm` guards of the tool that asked, each with the roles that decide it: an approver holds one of EVERY guard's. */
        readonly guard_deciders: readonly GuardDeciders[];
        readonly carried_out_at: Date | undefined;
        readonly not_carried_out_reason: string | undefined;
    };

/**
 * What a request is ABOUT, without what it holds: its kind, and the transition, the verb, target and
 * guards, or the grant and its sections. The part a reader that never selects a held write's
 * values — a trace — can ask for alone.
 */
export type ApprovalRequestTarget =
    | Omit<Extract<ApprovalRequestSubject, { readonly kind: 'transition' }>, 'action_name'>
    | Pick<Extract<ApprovalRequestSubject, { readonly kind: 'write' }>, 'kind' | 'entity_name' | 'verb' | 'record_id' | 'guard_deciders'>
    | Pick<Extract<ApprovalRequestSubject, { readonly kind: 'role_assignment' }>, 'kind' | 'assignee_name' | 'role_name' | 'guard_deciders'>
    | Pick<Extract<ApprovalRequestSubject, { readonly kind: 'tool_outcome' }>, 'kind' | 'tool_directive_id' | 'guard_deciders'>
    | Pick<Extract<ApprovalRequestSubject, { readonly kind: 'tool_call' }>, 'kind' | 'tool_directive_id' | 'guard_deciders'>;

const optionalString = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

const jsonOf = (value: unknown): unknown => (typeof value === 'string' ? JSON.parse(value) as unknown : value);

/** A write request's minted references by composite path, as stored (`runtime.is_held_subjects`); absent when it minted none. */
const heldSubjectsOf = (row: Record<string, unknown>): Readonly<Record<string, string>> | undefined => {
    if (row.held_subjects == null) return undefined;
    const stored = jsonOf(row.held_subjects);
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)
        || !Object.values(stored).every((ref) => typeof ref === 'string')) {
        throw new Error(`write approval request ${String(row.id)} carries unreadable held subjects`);
    }
    return stored as Record<string, string>;
};

const isGuardDeciders = (value: unknown): value is GuardDeciders =>
    value !== null && typeof value === 'object'
    && typeof (value as { guard?: unknown }).guard === 'string'
    && Array.isArray((value as { deciders?: unknown }).deciders)
    && ((value as { deciders: unknown[] }).deciders).every((r) => typeof r === 'string');

/**
 * The {@link ApprovalRequestTarget} of a stored row. THROWS on a row its CHECKs should have
 * refused, for the reason {@link approvalRequestStatusOf} does: a silently-defaulted kind is a HITL
 * decision read in the wrong vocabulary.
 */
export const approvalRequestTargetOf = (row: Readonly<Record<string, unknown>>): ApprovalRequestTarget => {
    const kind = approvalRequestKindOf(row.kind);
    switch (kind) {
    case 'transition':
        return {
            kind,
            entity_name: String(row.entity_name),
            instance_id: String(row.instance_id),
            record_id: Number(row.record_id),
            field_name: String(row.field_name),
            current_state: String(row.current_state),
            requested_transition: String(row.requested_transition),
        };
    case 'write': {
        const verb = row.verb;
        if (!(APPROVAL_WRITE_VERBS as readonly unknown[]).includes(verb)) {
            throw new Error(`write approval request ${String(row.id)} carries the verb ${JSON.stringify(verb)}`);
        }
        return {
            kind,
            entity_name: String(row.entity_name),
            verb: verb as ApprovalWriteVerb,
            record_id: row.record_id == null ? undefined : Number(row.record_id),
            guard_deciders: heldGuardsOf(row),
        };
    }
    case 'role_assignment':
        if (typeof row.assignee_name !== 'string' || typeof row.role_name !== 'string') {
            throw new Error(`role_assignment approval request ${String(row.id)} names no assignee or role`);
        }
        return { kind, assignee_name: row.assignee_name, role_name: row.role_name, guard_deciders: guardDecidersOf(row) };
    case 'tool_outcome':
        if (typeof row.tool_directive_id !== 'string') {
            throw new Error(`tool_outcome approval request ${String(row.id)} names no directive`);
        }
        return { kind, tool_directive_id: row.tool_directive_id, guard_deciders: guardDecidersOf(row) };
    case 'tool_call':
        // The run that waits on it is the row's `flow_instance_id`, which its CHECK requires and the common half carries.
        if (typeof row.tool_directive_id !== 'string') {
            throw new Error(`tool_call approval request ${String(row.id)} names no directive`);
        }
        return { kind, tool_directive_id: row.tool_directive_id, guard_deciders: guardDecidersOf(row) };
    }
};

/** A stored guard's `quorum`, when it declares one (the column CHECK holds it a whole number of at least 1). */
const quorumOfStored = (g: object): { quorum?: number } =>
    typeof (g as { quorum?: unknown }).quorum === 'number' ? { quorum: (g as { quorum: number }).quorum } : {};

/** A row's guards and deciders, which the write and role-assignment CHECKs require. */
function guardDecidersOf(row: Readonly<Record<string, unknown>>): GuardDeciders[] {
    const guards = jsonOf(row.guard_deciders);
    if (!Array.isArray(guards) || !guards.every(isGuardDeciders)) {
        throw new Error(`${String(row.kind)} approval request ${String(row.id)} carries no readable guards and deciders`);
    }
    return guards.map((g) => ({ guard: g.guard, deciders: [...g.deciders], ...quorumOfStored(g) }));
}

const isNames = (value: unknown): value is string[] => Array.isArray(value) && value.every((name) => typeof name === 'string');

const isHeldGuard = (value: unknown): value is HeldGuard =>
    isGuardDeciders(value)
    && (HELD_GUARD_ELEMENTS as readonly unknown[]).includes((value as { element?: unknown }).element)
    && typeof (value as { entity?: unknown }).entity === 'string'
    && isNames((value as { reads?: unknown }).reads);

/** A held write's guards, each with where its words are declared, which the raise always stores. */
function heldGuardsOf(row: Readonly<Record<string, unknown>>): HeldGuard[] {
    const guards = jsonOf(row.guard_deciders);
    if (!Array.isArray(guards) || !guards.every(isHeldGuard)) {
        throw new Error(`write approval request ${String(row.id)} carries no readable guards`);
    }
    return guards.map((g) => ({ guard: g.guard, deciders: [...g.deciders], ...quorumOfStored(g), element: g.element, entity: g.entity, reads: [...g.reads] }));
}

/**
 * The discriminated half of a stored row: its {@link ApprovalRequestTarget} and, for a held write,
 * what it holds. THROWS on a row its CHECKs should have refused, as the target does.
 */
export const approvalRequestSubjectOf = (row: Readonly<Record<string, unknown>>): ApprovalRequestSubject => {
    const target = approvalRequestTargetOf(row);
    const carriedOut = {
        carried_out_at: row.carried_out_at == null ? undefined : new Date(row.carried_out_at as string | Date),
        not_carried_out_reason: optionalString(row.not_carried_out_reason),
    };
    if (target.kind === 'transition') return { ...target, action_name: optionalString(row.governed_action) };
    if (target.kind === 'tool_outcome' || target.kind === 'tool_call') return { ...target, ...carriedOut };
    if (target.kind === 'role_assignment') {
        return {
            ...target,
            assignment_expires_at: row.assignment_expires_at == null ? undefined : new Date(row.assignment_expires_at as string | Date),
            ...carriedOut,
        };
    }
    const payload = jsonOf(row.write_payload);
    if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error(`write approval request ${String(row.id)} carries no readable payload`);
    }
    const sealedPersonal = row.sealed_personal == null ? undefined : jsonOf(row.sealed_personal);
    if (sealedPersonal !== undefined && (sealedPersonal === null || typeof sealedPersonal !== 'object' || Array.isArray(sealedPersonal))) {
        throw new Error(`write approval request ${String(row.id)} carries an unreadable sealed payload`);
    }
    return {
        ...target,
        write_payload: payload as Record<string, unknown>,
        sealed_personal: sealedPersonal as Record<string, unknown> | undefined,
        held_subjects: heldSubjectsOf(row),
        write_identity_mac: String(row.write_identity_mac),
        record_digest: optionalString(row.record_digest),
        owner_name: optionalString(row.owner_name),
        action_name: optionalString(row.governed_action),
        ...carriedOut,
    };
};

/**
 * How many DISTINCT deciders must approve a request before it is `approved`, derived once.
 * A transition request carries its transition's quorum; every other kind is approved by deciders who each hold
 * a role of EVERY guard (`guard_deciders`), so the count that satisfies all of them is the largest of the
 * guards' quorums.
 */
export function approvalsRequiredOf(request: {
    readonly quorum: number;
    readonly guard_deciders?: readonly GuardDeciders[] | undefined;
}): number {
    const guards = request.guard_deciders ?? [];
    return guards.length === 0 ? request.quorum : Math.max(request.quorum, ...guards.map((g) => g.quorum ?? 1));
}
