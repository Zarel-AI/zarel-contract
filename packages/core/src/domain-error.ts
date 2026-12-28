// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Domain error hierarchy
 *
 * Domain errors carry structured metadata (code, context) and extend Error
 * so they are both throwable in service code and usable as Result<T, DomainError>
 * value objects at application boundaries.
 */
import { declared, declaredIfAny, rowValue, rowValueIfAny, type ContextValue } from './error-context.js';

export type ErrorCode =
    | 'VALIDATION_ERROR'
    | 'NOT_FOUND'
    | 'PERMISSION_DENIED'
    | 'CONFLICT'
    | 'CONSTRAINT_VIOLATION'
    // 22001 — a value longer than the column that stores it. A data exception (class
    // 22), not an integrity constraint (class 23), so it is its own code rather than a
    // fifth `ConstraintKind`.
    | 'VALUE_TOO_LONG'
    | 'INFRASTRUCTURE_ERROR'
    // A transition that requires a reason, named by the wire's own code (`gateOutcomeForCode`).
    | 'reason_required'
    // An anonymous visitor's source has no write left for now (`http-surface` §2).
    | 'ANONYMOUS_WRITE_LIMIT'
    | 'OWNER_ROLE_PROTECTED'
    | 'ASSIGNMENT_USER_NOT_FOUND'
    | 'ASSIGNMENT_ROLE_NOT_FOUND'
    // ZA006 — a secret keyed to a declaration that is not there.
    | 'SECRET_DECLARATION_NOT_FOUND'
    | 'DECLARATION_HAS_LIVE_DEPENDENTS'
    // ZA020 — a loan of a service its lender has not to lend.
    | 'LENT_LLM_SERVICE_UNAVAILABLE'
    // ZA008 — a field cannot take `constraints.unique` while live records share a value.
    | 'UNIQUE_DECLARATION_BLOCKED'
    // ZA009 — a `users` field an identity upstream links people by stops being unique, or a string.
    | 'IDENTITY_LINK_FIELD_BROKEN'
    // ZA012 — a role would approve a contract section it cannot read.
    | 'APPROVE_WITHOUT_READ'
    // ZA014 — a release of a tenant's audit trail override found none in force.
    | 'AUDIT_TRAIL_OVERRIDE_NOT_IN_FORCE'
    // ZA015 — an assignment would grant a role a capability contributes, which nobody holds.
    | 'CONTRIBUTED_ROLE_PROTECTED'
    // ZA017 — a tenant-plane write reached a declaration someone but the tenant produced, or a row of one.
    | 'PRODUCED_ELSEWHERE'
    | 'TENANT_ISOLATION'
    | 'TOOL_NAME_COLLISION'
    // Gatekeeper write-floor typed outcomes.
    | 'PRECONDITION_FAILED'
    | 'ACTION_REQUIRED'
    | 'CONFIRMATION_REQUIRED'
    // A confirm guard fired on a write whose actor cannot consent; it is held for a person.
    | 'PENDING_PERSON_DECISION'
    // A confirm guard fired on a write nobody present can consent to, and names nobody who could decide it.
    | 'NO_DECIDER'
    // A write of a state field an approval request already waits on: refused until that request is decided, rejected or expired.
    | 'APPROVAL_REQUEST_PENDING'
    // ADR-0149 D5: what a write's verdict read changed before the write could commit.
    | 'WORLD_CHANGED'
    // A record write whose `If-Match` the row moved past: `412`, and nothing written.
    | 'RECORD_VERSION_MISMATCH'
    // A turn whose session write did not land: it is not kept, and must not be answered.
    | 'TURN_NOT_PERSISTED'
    // A turn an erasure refused: nothing is wrong with the server, and retrying changes nothing.
    | 'TURN_REFUSED_ERASED'
    // A turn a conversation's ceilings do not admit.
    | 'CONVERSATION_TURN_LIMIT'
    | 'CONVERSATION_TOKEN_LIMIT'
    | 'CONFIRMATION_NOT_PENDING'
    | 'SESSION_NOT_FOUND'
    | 'SESSION_REQUIRED'
    | 'MODEL_UNAVAILABLE'
    // A turn that has not acted, whose every service failed it: retryable, and nothing is kept.
    | 'NO_LLM_SERVICE_ANSWERED'
    // A turn whose compilation a service answered with no intent: retryable, and nothing is kept.
    | 'INTENT_NOT_COMPILED'
    // A turn whose LLM service could not be resolved.
    | 'UNKNOWN_LLM_SERVICE'
    | 'LLM_SERVICE_UNAUTHORIZED'
    | 'SESSION_PINNED_SERVICE_UNAUTHORIZED'
    | 'NO_CREDENTIAL_CONFIGURED'
    | 'CREDENTIAL_UNREADABLE'
    | 'PROVIDER_NOT_ALLOWED'
    | 'NO_AUTHORIZED_LLM_SERVICE'
    // A contract whose semantic layer cannot word a hard refusal's control message.
    | 'HARD_REFUSAL_SEMANTIC_CORRUPTION'
    // An external tool's call: refused by an outbound rule, timed out, or refused by its OAuth server.
    | 'EXTERNAL_CALL_REFUSED'
    | 'EXTERNAL_CALL_TIMEOUT'
    | 'OAUTH_REFUSED'
    // A locale, or a semantic-locale filename, the platform does not recognise.
    | 'unsupported_locale'
    | 'invalid_locale_filename'
    // What a write's contract refuses: its `conditions` vocabulary, a field's binding, a `validations` rule.
    | 'unsupported_condition_keys'
    | 'pseudo_role_refused'
    | 'binding_violation'
    | 'validation_violation';

/**
 * An error's variable parts, each typed by its class (`./error-context.js`): a declared name the
 * log writes, or a row value it never writes. The message itself is fixed.
 */
export interface DomainErrorContext {
    readonly [key: string]: ContextValue | undefined;
}

/**
 * What says a class is `DomainError` or derives from it, whichever copy of this module built it: a
 * `Symbol.for` key, because this package ships a CommonJS and an ESM build, and an `instanceof` answers
 * no across the two. Read only by {@link isDomainError}.
 */
const IS_DOMAIN_ERROR: unique symbol = Symbol.for('@zarel-ai/core/domain-error');

export class DomainError extends Error {
    static readonly [IS_DOMAIN_ERROR] = true;
    readonly code: ErrorCode;
    readonly context: DomainErrorContext;

    /**
     * `options.cause` keeps the error this one was built from: code may read it, and a log
     * record writes only its class and code.
     */
    constructor(code: ErrorCode, message: string, context: DomainErrorContext = {}, options?: ErrorOptions) {
        super(message, options);
        this.name = 'DomainError';
        this.code = code;
        this.context = context;
    }
}

/** Is `value` a `DomainError` of any copy of this module? By its class's mark, inherited by every subclass. */
export function isDomainError(value: unknown): value is DomainError {
    if (!(value instanceof Error)) return false;
    const ctor: unknown = (value as { readonly constructor?: unknown }).constructor;
    return (typeof ctor === 'function' || (typeof ctor === 'object' && ctor !== null))
        && (ctor as { readonly [IS_DOMAIN_ERROR]?: unknown })[IS_DOMAIN_ERROR] === true;
}

/**
 * What was asked for is refused as invalid. The message is fixed: each reason is a sentence for
 * whoever asked, and may quote what they supplied, so it travels in the context as a row value. A log
 * record counts the reasons and writes none; `errorTextOf` composes them for the reader, and `errors`
 * keeps the list for a caller that re-words or re-collects them.
 */
export class ValidationError extends DomainError {
    readonly errors: string[];

    constructor(errors: string[], context: DomainErrorContext = {}) {
        super('VALIDATION_ERROR', 'Validation failed', { errors: errors.map(rowValue), ...context });
        this.name = 'ValidationError';
        this.errors = errors;
    }
}

/**
 * Nothing answers to `id` among `entity`'s. The entity is a declared name; the id is a row value
 * whatever it names, because it matched nothing: it is what the caller supplied, never a name the
 * contract is known to declare.
 */
export class NotFoundError extends DomainError {
    constructor(entity: string, id: string | number) {
        super('NOT_FOUND', 'not found', { entity: declared(entity), id: rowValue(id) });
        this.name = 'NotFoundError';
    }
}

/**
 * The caller may not do what it asked. The message is fixed: why it is refused travels in the
 * context — a `reason` the platform's code spells as `declared(…)`, and what the request named as
 * `declared(…)` or `rowValue(…)` by what it is.
 */
export class PermissionDeniedError extends DomainError {
    constructor(context: DomainErrorContext = {}, options?: ErrorOptions) {
        super('PERMISSION_DENIED', 'permission denied', context, options);
        this.name = 'PermissionDeniedError';
    }
}

/**
 * The state blocks the request, not the request itself. The message is fixed: what conflicts
 * travels in the context, a `reason` as `declared(…)` and what the request named by what it is.
 */
export class ConflictError extends DomainError {
    constructor(context: DomainErrorContext = {}, options?: ErrorOptions) {
        super('CONFLICT', 'the request conflicts with the current state', context, options);
        this.name = 'ConflictError';
    }
}

/**
 * The platform broke, and retrying may help. Each construction says what broke as a string literal, which
 * `lint-an-error-of-ours-builds-a-fixed-message` holds it to: which entity, which tenant, which
 * operation travels in the context, typed, and the failure it was built from stays on `cause`.
 */
export class InfrastructureError extends DomainError {
    readonly cause?: Error;

    constructor(message: string, context: DomainErrorContext = {}, cause?: Error) {
        super('INFRASTRUCTURE_ERROR', message, context);
        this.name = 'InfrastructureError';
        this.cause = cause;
    }
}

/**
 * A database integrity-constraint failure (unique / foreign-key / check /
 * not-null). Distinguished from `InfrastructureError` (transient/connection/bug)
 * so a bad-contract write can surface as a 422 while a transient failure surfaces
 * as a retryable 500. The classifier `classifyDbError` (data-access)
 * decides `constraintKind` from the Postgres SQLSTATE.
 *
 * The message is fixed: the kind and the schema-defined constraint name are declared
 * parts of the context, beside what `options.context` adds (the operation, what the write named).
 * Never the pg `detail` field, which embeds row values: the raw driver error is retained only in
 * `cause` (server-side).
 */
export type ConstraintKind = 'unique' | 'foreign_key' | 'check' | 'not_null';

export class ConstraintViolationError extends DomainError {
    readonly constraintKind: ConstraintKind;
    readonly constraint?: string;
    readonly cause?: Error;

    constructor(
        constraintKind: ConstraintKind,
        options: { constraint?: string; cause?: Error; context?: DomainErrorContext } = {},
    ) {
        super('CONSTRAINT_VIOLATION', 'a database constraint refused the write', {
            kind: declared(constraintKind),
            constraint: declaredIfAny(options.constraint),
            ...options.context,
        });
        this.name = 'ConstraintViolationError';
        this.constraintKind = constraintKind;
        this.constraint = options.constraint;
        this.cause = options.cause;
    }
}

/**
 * SQLSTATE `22001` (`string_data_right_truncation`) — the write carried a value longer
 * than the column that stores it. A CLIENT fault, mapped to 422, for the same reason
 * `23514` is: the request is well-formed and the stored schema refuses its content.
 *
 * Its own type rather than a fifth `ConstraintKind` because `22001` is a data exception
 * (SQLSTATE class 22), not an integrity-constraint violation (class 23): there is no
 * constraint to name, so `ConstraintViolationError`'s `constraint` field would always be
 * absent and its `KIND_LABEL` sentence would name a constraint that does not exist.
 *
 * THE MESSAGE NAMES NO COLUMN AND NO VALUE, and that is deliberate twice over. Postgres
 * does not report which column truncated — `22001` carries the TYPE (`character
 * varying(32)`) and nothing else — so a message that named one would be a guess; and the
 * raw driver text is kept only on `cause` (server-side), like every other client fault
 * here, so a row value can never reach the caller.
 *
 * A parser that bounds its own input answers 400 and names the field before this can
 * fire. This is the floor under every path that does not, which is every column in the
 * tree rather than the slug-shaped ones a parser happens to bound.
 */
export class ValueTooLongError extends DomainError {
    readonly cause?: Error;

    constructor(context: DomainErrorContext = {}, cause?: Error) {
        super('VALUE_TOO_LONG', 'a value in this request is longer than the column that stores it', context);
        this.name = 'ValueTooLongError';
        this.cause = cause;
    }
}

/**
 * What a platform trigger's refusal names (SQLSTATEs `ZA001`–`ZA015`, `scripts/library/db-error-codes.mjs`).
 *
 * Every class below carries a FIXED message (`engineering-process` §6). The trigger states its
 * parts apart from its sentence, as the JSON of its `DETAIL`, and `classifyDbError` (data-access) reads
 * them into one of these shapes; the class puts each in its context with the kind its field's type
 * declares — a name the contract declares as `declared`, a name a request supplied that matched nothing,
 * a user name, a record id, a tenant or a count as `rowValue`. The trigger's own `MESSAGE` is read by
 * nothing in the application, so a value it quotes reaches no application log. A raise that stated no `DETAIL` leaves every part
 * absent: the class's fixed message is still the whole answer.
 */
export interface OwnerRoleRefusal {
    /** The owner-marked role, a declaration. */
    readonly role?: string | undefined;
    /** What of the role the write touched. */
    readonly protects?: 'role' | 'policies' | 'assignments' | undefined;
    /** The table whose write found the platform identity setting missing (fail closed). */
    readonly table?: string | undefined;
    /** That setting: the role is refused because the database cannot tell the platform's session. */
    readonly missingSetting?: string | undefined;
}

export interface AssignmentUserRefusal {
    /** The user the assignment named: a row value. */
    readonly user?: string | undefined;
    /** Whether a `users` record or an API key was looked for. */
    readonly kind?: 'users record' | 'API key' | undefined;
    readonly tenant?: string | undefined;
}

export interface AssignmentRoleRefusal {
    /** The role the assignment named, which matched no declaration: what the request supplied. */
    readonly role?: string | undefined;
    readonly tenant?: string | undefined;
}

export interface LiveDependentsRefusal {
    /** What kind of declaration the write removes (`role`, `channel`, `entity`, `field`, a secret kind). */
    readonly kind?: string | undefined;
    /** The declaration, which exists: it is what the live rows reference. */
    readonly name?: string | undefined;
    /** The runtime row a secret is keyed to instead (an MCP connection, a webhook subscription): a record id. */
    readonly id?: string | undefined;
    /** How many live rows still reference it. */
    readonly dependents?: number | undefined;
    /** What to do first, a sentence the trigger owns. */
    readonly fix?: string | undefined;
    /** The table the guard is attached to without a mapping (our own fault). */
    readonly table?: string | undefined;
}

export interface SecretDeclarationRefusal {
    /** The secret's kind, from the catalog. */
    readonly kind?: string | undefined;
    /** The declaration the secret named, which matched nothing: what the request supplied. */
    readonly name?: string | undefined;
    readonly tenant?: string | undefined;
}

export interface PinnedLlmServiceRefusal {
    /** The service the session was to be pinned to, which is not in force. */
    readonly name?: string | undefined;
    readonly tenant?: string | undefined;
}

export interface LentLlmServiceRefusal {
    /** The service that was to be lent, and the provider it was named with. */
    readonly name?: string | undefined;
    readonly provider?: string | undefined;
    /** The tenant it was to be lent to. */
    readonly tenant?: string | undefined;
    /** What the lender has not: a service of its own by that name and provider, or its credential. */
    readonly lacks?: 'service' | 'credential' | undefined;
}

export interface IdentityLinkRefusal {
    /** The identity upstream, a declaration. */
    readonly upstream?: string | undefined;
    /** The `users` field it links people by, a declaration. */
    readonly field?: string | undefined;
}

export interface ApproveWithoutReadRefusal {
    readonly role?: string | undefined;
    readonly section?: string | undefined;
}

/**
 * The owner-role protection trigger (SQLSTATE ZA001) rejected a
 * write to a platform-managed role / its policies / its assignments. A client/
 * authorization fault, never a server fault: a replayed snapshot legitimately
 * re-asserts a platform-managed assignment and the importer skips it.
 *
 * The role and what of it was touched travel in the context; the raw driver error
 * is retained only on `cause` (server-side), mirroring `InfrastructureError` /
 * `ConstraintViolationError`.
 */
export class OwnerRoleProtectedError extends DomainError {
    readonly cause?: Error;

    constructor(refused: OwnerRoleRefusal = {}, cause?: Error) {
        super('OWNER_ROLE_PROTECTED', 'a platform-managed role, its policies and its assignments are written only by the platform', {
            role: declaredIfAny(refused.role),
            protects: declaredIfAny(refused.protects),
            table: declaredIfAny(refused.table),
            missing_setting: declaredIfAny(refused.missingSetting),
        });
        this.name = 'OwnerRoleProtectedError';
        this.cause = cause;
    }
}

/**
 * The assignment-user-existence trigger (SQLSTATE ZA002) rejected a
 * role assignment naming a user with no live `users` record. A client fault
 * (the request named a missing user), never a server fault — mapped to 422.
 *
 * The user it named is a row value in the context, never in the message; the raw
 * driver error is retained only on `cause`.
 * `classifyDbError` (data-access) is the single point that types ZA002.
 */
export class AssignmentUserNotFoundError extends DomainError {
    readonly cause?: Error;

    constructor(refused: AssignmentUserRefusal = {}, cause?: Error) {
        super('ASSIGNMENT_USER_NOT_FOUND', 'the assignment names no live user', {
            user: rowValueIfAny(refused.user),
            kind: declaredIfAny(refused.kind),
            tenant: rowValueIfAny(refused.tenant),
        });
        this.name = 'AssignmentUserNotFoundError';
        this.cause = cause;
    }
}

/**
 * The assignment-role-existence trigger (SQLSTATE ZA007) rejected a role
 * assignment naming a role with no live `contract.roles` row. A client fault (the
 * request named a missing role), never a server fault — mapped to 422.
 *
 * The SIBLING of `AssignmentUserNotFoundError`, and separate from it on purpose: an
 * operator who mistyped a role needs to be told which of the two identifiers was
 * wrong, and the two guards have different origins — the user side was always a
 * trigger, the role side was a foreign key until it was dropped for the
 * sake of its DELETE half. `classifyDbError` (data-access) is the single point that
 * types ZA007.
 */
export class AssignmentRoleNotFoundError extends DomainError {
    readonly cause?: Error;

    constructor(refused: AssignmentRoleRefusal = {}, cause?: Error) {
        super('ASSIGNMENT_ROLE_NOT_FOUND', 'the assignment names no live role', {
            role: rowValueIfAny(refused.role),
            tenant: rowValueIfAny(refused.tenant),
        });
        this.name = 'AssignmentRoleNotFoundError';
        this.cause = cause;
    }
}

/**
 * ZA004 — a declaration cannot be removed while a LIVE runtime dependent references
 * it (`contract.za_refuse_delete_with_live_dependents`).
 *
 * A client fault: the STATE blocks the request, not the request itself, so it is 409
 * CONFLICT rather than the 422 a bare foreign-key violation would have produced.
 * Publishing a document that drops a role is a valid publish; holding live
 * assignments to that role is what makes it impossible right now. The dependent is
 * named, with the fix — for a secret-owning declaration, its stored credential, which
 * the tenant supplied and cannot regenerate, so the guard refuses rather than
 * cascading and says to delete the credential first.
 */
export class DeclarationHasLiveDependentsError extends DomainError {
    readonly cause?: Error;

    constructor(refused: LiveDependentsRefusal = {}, cause?: Error) {
        super('DECLARATION_HAS_LIVE_DEPENDENTS', 'the declaration cannot be removed while live rows still reference it', {
            kind: declaredIfAny(refused.kind),
            name: declaredIfAny(refused.name),
            id: rowValueIfAny(refused.id),
            dependents: rowValueIfAny(refused.dependents),
            fix: declaredIfAny(refused.fix),
            table: declaredIfAny(refused.table),
        });
        this.name = 'DeclarationHasLiveDependentsError';
        this.cause = cause;
    }
}

/**
 * ZA006 — a LIVE secret must name a LIVE declaration
 * (`runtime.za_require_secret_declaration`).
 *
 * The write-time INVERSE of {@link DeclarationHasLiveDependentsError}'s secret arm:
 * that one refuses to remove a declaration a secret still keys to; this one refuses
 * to store a secret keyed to a declaration that is not there. A client fault — the request named a
 * service the tenant does not declare — so it is 404, the same answer the route's
 * own existence check gives.
 *
 * Typed because the database is the AUTHORITY on this condition, not a second
 * opinion. The route check ahead of the write cannot be authoritative: it was
 * measured under READ COMMITTED (the deployment default; no call site raises the
 * isolation level) that a declaration soft-deleted by a concurrent republish
 * between the check and the INSERT is visible to the trigger's own snapshot even
 * when both run in ONE transaction. Sharing a transaction does not close that
 * window — only a lock on the declaration row would, and that is a cross-plane
 * lock no caller can be relied on to take. So the refusal is typed where it is
 * raised, which makes the answer correct for EVERY writer of `runtime.secrets`
 * rather than for the callers that remembered.
 */
export class SecretDeclarationNotFoundError extends DomainError {
    readonly cause?: Error;

    constructor(refused: SecretDeclarationRefusal = {}, cause?: Error) {
        super('SECRET_DECLARATION_NOT_FOUND', 'the secret names no live declaration', {
            kind: declaredIfAny(refused.kind),
            name: rowValueIfAny(refused.name),
            tenant: rowValueIfAny(refused.tenant),
        });
        this.name = 'SecretDeclarationNotFoundError';
        this.cause = cause;
    }
}

/**
 * ZA019 — a conversation would be pinned to an LLM service that is not in force
 * (`runtime.za_require_pinned_llm_service`, FR-B05).
 *
 * The write-time inverse of {@link DeclarationHasLiveDependentsError}'s conversation arm: a service
 * withdrawn after the request read it and before its session was written. The same fact the doors'
 * own check of the service answers, so it carries that answer's code. `serviceName` is the tenant's
 * configuration, for a door to release or withhold by who asks; the logged context never writes it.
 */
export class PinnedLlmServiceNotFoundError extends DomainError {
    declare readonly code: 'UNKNOWN_LLM_SERVICE';
    readonly serviceName: string | undefined;
    readonly cause?: Error;

    constructor(refused: PinnedLlmServiceRefusal = {}, cause?: Error) {
        super('UNKNOWN_LLM_SERVICE', 'the conversation names no llm service in force', {
            name: rowValueIfAny(refused.name),
            tenant: rowValueIfAny(refused.tenant),
        });
        this.name = 'PinnedLlmServiceNotFoundError';
        this.serviceName = refused.name;
        this.cause = cause;
    }
}

/**
 * ZA020 — a tenant would be lent an LLM service its lender has not to lend (`contract.za_require_lent_llm_service`):
 * it declares none of its own by that name and provider, or holds no credential for it. `refused` is what the
 * door that lends says of it.
 */
export class LentLlmServiceUnavailableError extends DomainError {
    readonly cause?: Error;

    constructor(readonly refused: LentLlmServiceRefusal = {}, cause?: Error) {
        super('LENT_LLM_SERVICE_UNAVAILABLE', 'the lender has no such llm service of its own to lend', {
            name: rowValueIfAny(refused.name),
            provider: rowValueIfAny(refused.provider),
            tenant: rowValueIfAny(refused.tenant),
            lacks: declaredIfAny(refused.lacks),
        });
        this.name = 'LentLlmServiceUnavailableError';
        this.cause = cause;
    }
}

/**
 * ZA008 — a field cannot take `constraints.unique` while live records already share a
 * value for it (`runtime.sync_records_unique_for_field`).
 *
 * The sibling of {@link DeclarationHasLiveDependentsError} and a client fault for the
 * same reason: the STATE blocks the request, not the request itself. Publishing a
 * document that declares a field unique is a valid publish; holding duplicates in that
 * field is what makes it impossible right now.
 *
 * Typed because the alternative is a 500. The reconciliation raises inside the publish
 * transaction, and `runWrite` re-propagates an `InfrastructureError` as a server fault —
 * so an unmapped ZA008 renders an operator's ordinary data problem as "something broke",
 * with the parts the trigger stated thrown away one layer down.
 *
 * The context carries the entity, the field, and COUNTS — never a stored value. A publish
 * is authorized per contract section while reading records is a different resource family
 * with its own grants, `fields:` attenuation and `owner` scoping, so a quoted value here
 * would be a cross-plane read oracle. A count confirms a guess at best, which is the
 * strength any unique-constraint violation already has.
 */
export class UniqueDeclarationBlockedError extends DomainError {
    readonly cause?: Error;

    constructor(
        /**
         * The field and the counts, as the trigger states them apart from its sentence (its
         * `DETAIL`): what a publish reports as a finding (ADR-0150 D3). Absent when the raise
         * carried none.
         */
        readonly blocked?: { readonly entity: string; readonly field: string; readonly records: number; readonly values: number },
        cause?: Error,
    ) {
        super(
            'UNIQUE_DECLARATION_BLOCKED',
            'the field cannot take constraint `unique` while live records already share a value for it; the values are not quoted: read them through the record surface, where your record grants apply',
            {
                entity: declaredIfAny(blocked?.entity),
                field: declaredIfAny(blocked?.field),
                records: rowValueIfAny(blocked?.records),
                values: rowValueIfAny(blocked?.values),
            },
        );
        this.name = 'UniqueDeclarationBlockedError';
        this.cause = cause;
    }
}

/**
 * ZA009 — a write would leave an identity upstream's `link_by_verified_email` naming something that
 * is not a live, unique string field of `users` (`contract.za_identity_link_field_holds`): a field it
 * names taken off `unique`, retyped or removed, or an upstream declared over one.
 *
 * A client fault, and a CONFLICT for the same reason as {@link UniqueDeclarationBlockedError}: the
 * request is well-formed, and the upstream that depends on the field is what blocks it. The context
 * names the upstream and the field — both declarations the caller can already read — and what to do.
 */
export class IdentityLinkFieldBrokenError extends DomainError {
    readonly cause?: Error;

    constructor(refused: IdentityLinkRefusal = {}, cause?: Error) {
        super(
            'IDENTITY_LINK_FIELD_BROKEN',
            'an identity upstream links people by this users field, which must stay a unique string field of users; remove link_by_verified_email from that upstream first',
            {
                upstream: declaredIfAny(refused.upstream),
                field: declaredIfAny(refused.field),
            },
        );
        this.name = 'IdentityLinkFieldBrokenError';
        this.cause = cause;
    }
}

/**
 * ZA012 — a write would leave a role holding `approve` on a contract section without `read` on it
 * (`contract.za_approve_needs_read`): an approver approves what they can read.
 *
 * A client fault, and a VALIDATION one: the contract the write would leave is what is refused, and
 * the context names the role and the section, both of which the caller wrote.
 */
export class ApproveWithoutReadError extends DomainError {
    readonly cause?: Error;

    constructor(refused: ApproveWithoutReadRefusal = {}, cause?: Error) {
        super('APPROVE_WITHOUT_READ', 'a role may approve a contract section only if it can read it; grant read on it too, or remove approve', {
            role: declaredIfAny(refused.role),
            section: declaredIfAny(refused.section),
        });
        this.name = 'ApproveWithoutReadError';
        this.cause = cause;
    }
}

/**
 * ZA014 — a release of a tenant's audit trail override found no override in force to end
 * (`audit.set_audit_trail_period`). Nothing was stored.
 *
 * A client fault, and a CONFLICT: the request is well formed, and the tenant's period history is what
 * refuses it. The tenant is a row value, so the log withholds it and its reader reads it.
 */
export class AuditTrailOverrideNotInForceError extends DomainError {
    readonly cause?: Error;

    constructor(refused: { readonly tenant?: string | undefined } = {}, cause?: Error) {
        super('AUDIT_TRAIL_OVERRIDE_NOT_IN_FORCE', 'the tenant has no audit trail override in force to release', {
            tenant: rowValueIfAny(refused.tenant),
        });
        this.name = 'AuditTrailOverrideNotInForceError';
        this.cause = cause;
    }
}

/**
 * ZA015 — an assignment would grant a role a capability contributes (`runtime.za_refuse_contributed_role_assignment`,
 * the capability bundle). Nobody holds one: the runtime acts as it, through no assignment row, so every writer is
 * refused, the platform's as a tenant's.
 *
 * A client/authorization fault (403), apart from `OwnerRoleProtectedError` because what refuses it is
 * not the owner's perimeter: no writer at all may make this row.
 */
export class ContributedRoleProtectedError extends DomainError {
    readonly cause?: Error;

    constructor(refused: { readonly role?: string | undefined } = {}, cause?: Error) {
        super('CONTRIBUTED_ROLE_PROTECTED', 'a role a capability contributes is held by nobody, so no assignment grants it', {
            role: declaredIfAny(refused.role),
        });
        this.name = 'ContributedRoleProtectedError';
        this.cause = cause;
    }
}

/** What a ZA017 refusal names: the row's table, the producer that closes it, and the declaration it is or belongs to. */
export interface ProducedElsewhereRefusal {
    readonly table?: string | undefined;
    readonly producer?: string | undefined;
    readonly name?: string | undefined;
}

/**
 * ZA017 — a tenant-plane writer changed, removed or added to a declaration someone but the tenant produced: a
 * capability's, the platform's owner envelope, a declaration the tenant's parent lends (spec
 * 20261216-200929-contract-provenance, FR-002). The generated `contract.za_refuse_tenant_plane_write` raises it on every
 * table holding a producer and every row that depends on one, so a refused write is never read as an absent row.
 *
 * A client/authorization fault (403): the request asked for a write its plane may not make, and the producer that
 * closes the row travels in the context.
 */
export class ProducedElsewhereError extends DomainError {
    readonly cause?: Error;

    constructor(refused: ProducedElsewhereRefusal = {}, cause?: Error) {
        super('PRODUCED_ELSEWHERE', 'a declaration someone but the tenant produced, and every row of it, is written only by its producer', {
            table: declaredIfAny(refused.table),
            producer: declaredIfAny(refused.producer),
            name: declaredIfAny(refused.name),
        });
        this.name = 'ProducedElsewhereError';
        this.cause = cause;
    }
}

/**
 * A read or write reached past the tenant it runs for, or found nothing it may touch there. The message
 * is fixed; what was asked for travels in the context.
 */
export class TenantIsolationError extends DomainError {
    constructor(context: DomainErrorContext = {}) {
        super('TENANT_ISOLATION', 'not found or access denied in this tenant', context);
        this.name = 'TenantIsolationError';
    }
}

/**
 * Raised by `contractToToolCatalog()` when one or more tool names are
 * emitted by more than one source (e.g. entity-CRUD vs state-machine).
 * The tenant's previous catalog is preserved on err.
 */
export class ToolNameCollisionError extends DomainError {
    readonly collisions: ReadonlyArray<{ name: string; sources: readonly string[] }>;

    constructor(collisions: ReadonlyArray<{ name: string; sources: readonly string[] }>) {
        super('TOOL_NAME_COLLISION', 'more than one source emits the same tool name', {
            collisions: collisions.map((c) => declared(`${c.name} (${c.sources.join(' vs ')})`)),
        });
        this.name = 'ToolNameCollisionError';
        this.collisions = collisions;
    }
}

/**
 * Why a turn was not kept — the answers a session's durability join gives besides "it landed".
 *
 * A conversation turn is answered only once the session store has kept it. When the write that
 * carried it did not land, the join rejects with one of these and the turn fails rather than being
 * answered over a write that did not happen. They are declared here, once, because three layers
 * name them: the store raises them, the conversation service lets them through, and the door
 * answers them.
 */
export const TURN_NOT_PERSISTED = 'TURN_NOT_PERSISTED' satisfies ErrorCode;

/**
 * Why a session write did not land: it failed (its error is on `cause`), the session could not be read
 * for it (also on `cause`), the session was retired under it, or it lost to another writer on every attempt.
 */
export type TurnNotPersistedReason = 'the session write failed' | 'the session could not be read' | 'the session was retired under the write' | 'the write lost to another writer on every attempt';

/** The session's write failed or could not land: the turn is not kept. */
export class TurnNotPersistedError extends DomainError {
    readonly cause?: unknown;

    constructor(reason: TurnNotPersistedReason, cause?: unknown) {
        super(TURN_NOT_PERSISTED, 'the turn was not persisted', { reason: declared(reason) });
        this.name = 'TurnNotPersistedError';
        this.cause = cause;
    }
}

/** A turn refused because a person its conversation holds, or the one speaking, has been erased. */
export const TURN_REFUSED_ERASED = 'TURN_REFUSED_ERASED' satisfies ErrorCode;

/**
 * The write of this turn was refused by an erasure (ADR-0153 Amendment 5): its session's key is gone, or
 * its speaker's subject is. Nothing is wrong with the server, and retrying changes nothing.
 */
export class TurnRefusedErasedError extends DomainError {
    readonly cause?: unknown;

    constructor(cause?: unknown) {
        super(TURN_REFUSED_ERASED, 'the turn was refused: a person its conversation holds has been erased');
        this.name = 'TurnRefusedErasedError';
        this.cause = cause;
    }
}

/** The codes a turn's durability join rejects with — each goes up as itself, never as an apology. */
const TURN_DURABILITY_CODES: ReadonlySet<string> = new Set<string>([TURN_NOT_PERSISTED, TURN_REFUSED_ERASED]);

/**
 * Whether `error` already says that the store did not keep a turn, and why: a durability code, or the
 * database's refusal of the session's pin, whose code a resolution refused before any write answers too.
 */
export function saysTurnNotKept(error: unknown): boolean {
    const code = (error as { readonly code?: unknown } | null | undefined)?.code;
    if (typeof code === 'string' && TURN_DURABILITY_CODES.has(code)) return true;
    // By name and not `instanceof`, which answers no across this package's two builds.
    return isDomainError(error) && error.name === 'PinnedLlmServiceNotFoundError';
}
