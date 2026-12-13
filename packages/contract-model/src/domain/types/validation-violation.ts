// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { declared, DomainError } from '@zarel-ai/core';

/**
 * Entity-level validation rule violations (entity `validations` — write-time
 * business invariants). Distinct concept from field `binding` and
 * field value conformance (`constraints`).
 */

/**
 * What a detail renders in place of a value read from a `personal` field (ADR-0153 Amendment 1, D1;
 * `regulatory` §6: a rule's message and detail render a `personal` value as redacted, whichever record
 * it was read from). A violation is answered to the caller and kept, append-only, in
 * `validation_violations/audit`, which no erasure reaches.
 */
export const REDACTED_PERSONAL_VALUE = '[redacted]' as const;

/** A single entity-level validation rule failure. Carries no commercial/plan semantics. */
export interface ValidationViolation {
    readonly entity: string;
    readonly rule_name: string;
    readonly on: 'create' | 'update' | 'delete';
    readonly message_key: string;
    /** Each detail's evaluated value, or {@link REDACTED_PERSONAL_VALUE} when it reads a `personal` field. */
    readonly details: Readonly<Record<string, unknown>>;
    /**
     * What the refused person is told, in their locale (`contracts`): the refusing check's
     * `description` from the contract's semantic plane — the requested locale, then the canonical
     * one — or the platform's structural sentence when the contract declares none. Static contract
     * text, never a value of the record, so it carries nothing `regulatory` §6 redacts.
     */
    readonly description: string;
    /** The refusing check's `label`, resolved the same way, when the contract declares one. */
    readonly label?: string;
}

/**
 * Thrown at the record-service write seam when a `validations` rule rejects a
 * write; translated to HTTP 422 `validation_violation` at the API layer. Mirrors
 * `BindingViolationError`, but is a separate type for a separate concept.
 */
export class ValidationViolationError extends DomainError {
    constructor(readonly violation: ValidationViolation) {
        super('validation_violation', 'a validation rule refused the write', { entity: declared(violation.entity), rule: declared(violation.rule_name) });
        this.name = 'ValidationViolationError';
    }
}

/**
 * What every surface tells the person a rule refused (`contracts`): the rule, and the words
 * its violation carries. One shape, read off the violation, for the REST error body, the MCP tool
 * result and the conversation reply, so no surface words a refusal of its own.
 */
export interface RefusalWords {
    readonly rule_name: string;
    readonly description: string;
    readonly label?: string;
}

/** The words a surface states for `violation`. */
export function refusalWordsOf(violation: ValidationViolation): RefusalWords {
    return {
        rule_name: violation.rule_name,
        description: violation.description,
        ...(violation.label === undefined ? {} : { label: violation.label }),
    };
}

/** `value` as {@link RefusalWords}, or `undefined`: what crosses a wire (a tool result's JSON) is read, never cast. */
export function parseRefusalWords(value: unknown): RefusalWords | undefined {
    if (typeof value !== 'object' || value === null) return undefined;
    const { rule_name: rule, description, label } = value as Record<string, unknown>;
    if (typeof rule !== 'string' || rule.length === 0) return undefined;
    if (typeof description !== 'string' || description.length === 0) return undefined;
    // The SDK's reader of the same shape (`parseRuleRefusal`) reads it the same way: a label that is no text is no label.
    return { rule_name: rule, description, ...(typeof label === 'string' ? { label } : {}) };
}
