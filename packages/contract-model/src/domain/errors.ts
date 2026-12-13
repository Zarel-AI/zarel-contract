// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Schema-engine domain errors
 *
 * Domain errors are value objects, returned via Result<T, DomainError>.
 * They are NOT thrown across layer boundaries.
 */

import {
    declared,
    DomainError,
    type DomainErrorContext,
    PermissionDeniedError as CorePermissionDeniedError,
    TenantIsolationError as CoreTenantIsolationError,
    rowValue,
    rowValueIfAny,
} from '@zarel-ai/core';
import type { ConfirmationGuard, ConfirmationToken, PendingPersonDecision } from './confirmation.js';
import type { HeldWritePlan } from './types/permission.js';

// ============================================================================
// RECORD / QUERY ERROR CLASSES (migrated to DomainError hierarchy)
// ============================================================================

/**
 * A record write or query is refused. The message is fixed: `reason` is a sentence for whoever
 * asked and may quote what they supplied, so it travels in the context as a row value, and `errorTextOf`
 * composes it for that reader. `field` names the declared field it is about.
 */
export class RecordValidationError extends DomainError {
    constructor(public readonly reason: string, public field?: string) {
        super('VALIDATION_ERROR', 'the record is refused', {
            field: field === undefined ? undefined : declared(field),
            reason: rowValue(reason),
        });
        this.name = 'RecordValidationError';
    }
}

// A unique-field collision (PG 23505 on the records unique index).
// Subclass of RecordValidationError so existing generic record routes keep
// mapping it to 400 (IS-A RecordValidationError), while paths that need an
// unambiguous conflict signal (Desk auth register → HTTP 409) can `instanceof`
// it.
export class UniqueViolationError extends RecordValidationError {
    constructor(reason: string, field?: string) {
        super(reason, field);
        this.name = 'UniqueViolationError';
    }
}

/** Why a list's filter or order was refused: a name the entity does not declare, or a field it cannot be compared on. */
export type QueryFieldRefusal = 'unknown_field' | 'field_not_queryable';

/**
 * A list's filter or order named what the database cannot answer for, so the list is refused rather
 * than answered with an empty page or an order it did not apply. `kind` is the wire code; `field` the
 * name refused. For `field_not_queryable`, `detail` says why the field cannot be compared; for
 * `unknown_field`, it names the reference a path tried to read through.
 */
export class QueryFieldRefusedError extends RecordValidationError {
    constructor(
        public readonly kind: QueryFieldRefusal,
        entityName: string,
        field: string,
        verb: 'filter' | 'sort',
        detail?: string,
    ) {
        const cannot = verb === 'filter' ? 'records cannot be filtered by it' : 'records cannot be sorted by it';
        const reason = kind === 'field_not_queryable'
            ? `Field '${field}' of '${entityName}' cannot be compared: ${detail ?? 'the database holds no value for it'}, so ${cannot}`
            : detail === undefined
                ? `Entity '${entityName}' has no field '${field}', so ${cannot}`
                : `Entity '${entityName}' has no field '${field}': '${detail}' holds a record's id, not the record, so filter by '${detail}' or by a field computed from it`;
        super(reason, field);
        this.name = 'QueryFieldRefusedError';
    }
}

/**
 * The actor may not do `action` on `resource`, both names the contract or the platform declares. Why
 * travels in `context` as a `reason` the platform spells, and anything the request supplied as
 * `rowValue(…)`: the message is the base's, fixed.
 */
export class PermissionError extends CorePermissionDeniedError {
    constructor(public readonly action: string, public readonly resource: string, context: DomainErrorContext = {}) {
        super({ entity: declared(resource), action: declared(action), ...context });
        this.name = 'PermissionError';
    }
}

export { CoreTenantIsolationError as TenantIsolationError };

/**
 * The tenant's contract registers no entity by the name asked for. That name is what the caller
 * supplied, so it is a row value, and so is the tenant; the entities it does register are declared.
 */
export class EntityNotFoundError extends DomainError {
    constructor(
        public entity_name: string,
        public tenant_name: string,
        public known_entities?: string[],
    ) {
        super('NOT_FOUND', 'the entity is not registered for this tenant', {
            entity: rowValue(entity_name),
            tenant: rowValue(tenant_name),
            known_entities: known_entities && known_entities.length > 0 ? known_entities.map(declared) : undefined,
        });
        this.name = 'EntityNotFoundError';
    }
}

// ============================================================================
// GATEKEEPER WRITE-FLOOR TYPED OUTCOMES
// ============================================================================
// Thrown by the record-service deterministic write floor when the gate blocks a
// mutation; mapped to typed HTTP codes by the runtime-api handlers (a capability
// denial reuses PermissionError → 403). Carrying the specific outcome as a class
// keeps the handler mapping an `instanceof` switch rather than string parsing.

/**
 * A declared precondition evaluated false against real records → 422. `reason`, when the floor's
 * verdict words one, is composed from what the request proposed: a row value.
 */
export class PreconditionFailedError extends DomainError {
    constructor(
        public action_name: string,
        public failed_preconditions: unknown[],
        reason?: string,
    ) {
        super('PRECONDITION_FAILED', 'the preconditions of the action are not met', {
            action: declared(action_name),
            reason: rowValueIfAny(reason),
        });
        this.name = 'PreconditionFailedError';
    }
}

/** A governed verb reached the floor without naming one of its actions, whatever their number, or
 *  through a named action that does not write a field it states → 400; the body lists the
 *  candidate action names. */
export class ActionRequiredError extends DomainError {
    /**
     * The first field `unwritten` names, so a form can say the refusal on it; absent when the write
     * named no action, or named one that is not a candidate.
     */
    public readonly field: string | undefined;

    /**
     * `unwritten`: the fields the write stated that the action it named does not write, empty
     * when the refusal is about the name. `candidate_actions` then lists the actions that write them.
     */
    constructor(
        public entity: string,
        public verb: string,
        public candidate_actions: string[],
        public readonly unwritten: readonly string[],
    ) {
        super('ACTION_REQUIRED', 'this write is governed by named actions: name one that writes every field it states', {
            entity: declared(entity),
            verb: declared(verb),
            candidates: candidate_actions.map(declared),
            ...(unwritten.length === 0 ? {} : { fields: unwritten.map(declared) }),
        });
        this.name = 'ActionRequiredError';
        this.field = unwritten[0];
    }
}

/** The write requires human confirmation → 409; the body carries a bound,
 *  expiring confirmation token.
 *
 *  Carries the FULL set of guards that fired on this write, because the token is
 *  bound to that set: satisfying one guard's prompt while another stayed hidden
 *  would produce a signed consent for a condition the human never saw. */
export class ConfirmationRequiredError extends DomainError {
    constructor(
        public guards: readonly ConfirmationGuard[],
        public confirmation_token?: ConfirmationToken,
        public expires_at?: string,
        /** The version of the contract the challenge was raised under, which its token binds. */
        public policy_version?: string,
        /** What a conversation's stash of this write is sealed under; only a turn's dispatch asks. */
        public held_write?: HeldWritePlan,
    ) {
        super('CONFIRMATION_REQUIRED', 'this write requires confirmation', { guards: guards.map((g) => declared(g.name)) });
        this.name = 'ConfirmationRequiredError';
    }
}

/**
 * A `confirm` guard fired on a write whose actor cannot consent, an API key: no token was
 * issued, and the write is held for a person, who decides it on an authenticated surface. Carries the
 * pending answer and nothing a caller could consent with.
 */
export class PendingPersonDecisionError extends DomainError {
    constructor(public readonly pending: PendingPersonDecision) {
        super('PENDING_PERSON_DECISION', 'this write is held for a person\'s decision', { guards: pending.guards.map((g) => declared(g.name)) });
        this.name = 'PendingPersonDecisionError';
    }
}
