// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Field-level parameter binding vocabulary.
 *
 * A `binding` block on an entity field declares how the field's value is
 * authoritatively controlled, independent of whatever an LLM proposes:
 *   - `bind`   — server derives the value from an authoritative source.
 *   - `assert` — the proposed value must satisfy a DSL rule against
 *                authoritative records.
 *   - `assert` + `immutable_after_set` — once set non-null, the value cannot
 *                change.
 *
 * The vocabulary is the same on the YAML/zod side (parser/entity-schemas.ts)
 * and the pure evaluator side (runtime/binding-evaluator.ts).
 */

import { declared, declaredIfAny, DomainError, rowValue } from '@zarel-ai/core';
import { ACTOR_BASE, ACTOR_MEMBERS, type ActorMember } from '@zarel-ai/expression-core';

/** A binding source: `actor.<member>`, one per member of the `actor` base. */
export type BindingSource = `${typeof ACTOR_BASE}.${ActorMember}`;

/**
 * Closed registry of authoritative sources a `bind` field — or an external tool's input (ADR-0152
 * D5) — may derive from. Each is a member of the `actor` base, which `expression-core` declares ONCE
 * (`ACTOR_MEMBERS`), so the sources are DERIVED from it and never listed here: a member added there
 * is a source here, and an `assert` can read exactly what a `bind` can derive. Both are
 * authenticated, not proposed (non-spoofable).
 */
export const SUPPORTED_BINDING_SOURCES = ACTOR_MEMBERS.map((member): BindingSource => `${ACTOR_BASE}.${member}`) as
    unknown as readonly [BindingSource, ...BindingSource[]];

/**
 * The sources an external tool's input may derive from that are NOT the actor: the CALL itself.
 * `call.idempotency_key` is the key of one `(run, step)` of a headless call, stable across
 * its retries and resumes, which the tool's server forwards to the third party so it can dedupe. Only
 * an external tool's input may bind it (a record field has no call), and a conversational call, which
 * has no run or step, refuses a tool that declares it.
 */
export const CALL_BINDING_SOURCES = ['call.idempotency_key'] as const;

export type CallBindingSource = typeof CALL_BINDING_SOURCES[number];

/** The binding of an external tool's input to a member of the call. */
export interface CallBinding {
    readonly bind: CallBindingSource;
}

/** Whether a `bind` source is a member of the call, not of the actor. */
export function isCallBindingSource(source: string): source is CallBindingSource {
    return (CALL_BINDING_SOURCES as readonly string[]).includes(source);
}

/**
 * The binding declaration — a union of exactly three forms, one per field.
 * The `mode` discriminator was dropped: the KEY discriminates the form
 * (`bind` / `assert` / `immutable_after_set`). Enforced by the zod union at the
 * contract belt.
 */
export type FieldBinding =
    | { readonly bind: BindingSource }
    | { readonly assert: string }
    | { readonly immutable_after_set: true };

/** A single binding failure — names the field + the rule description, never related-record values. */
export interface BindingViolation {
    readonly field: string;
    readonly reason: string;
}

/**
 * Carried in the existing validation error envelope; translated to HTTP 422
 * `binding_violation` at the API layer. Mirrors `UnsupportedConditionKeysError`.
 */
export class BindingViolationError extends DomainError {
    constructor(readonly violations: ReadonlyArray<BindingViolation>, where?: string) {
        super('binding_violation', 'a field binding refused the write', {
            where: declaredIfAny(where),
            fields: violations.map((v) => declared(v.field)),
            violations: violations.map((v) => rowValue(`${v.field} — ${v.reason}`)),
        });
        this.name = 'BindingViolationError';
    }
}
