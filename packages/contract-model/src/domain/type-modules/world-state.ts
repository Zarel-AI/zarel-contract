// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * WorldState domain types
 */

import type { OwnerId } from '@zarel-ai/core';
import type { ActionDefinitionRuntime } from './actions-and-process-model-runtime.js';

/**
 * What the world knows about one entity — WITNESSES, not an enumeration.
 *
 * Every gate predicate over records is an existence question (`records.length > 0`,
 * `records.some(...)`, and the negation of the latter), so the world carries at most ONE row
 * per declared question: a witness is present exactly when a matching record exists. That
 * makes `witnesses.some(p)` answer `p` truthfully while costing one row instead of the
 * entity. It also means the array is NOT the entity's contents and its length is NOT a count
 * — reading it as either is the mistake this name exists to prevent. (`count` used to sit
 * here; nothing ever read it, and under witnesses it could only have been a lie.)
 */
export interface EntitySnapshot {
    readonly name: string;
    readonly witnesses: ReadonlyArray<Record<string, unknown>>;
}

/**
 * The facts the deterministic gate reasons against: who is acting and what the world holds.
 *
 * It used to carry a `session: SessionSnapshot` too — roles, channel, turn count — which every
 * assembler filled and NOTHING read; its own `roles_snapshot` comment existed only to warn
 * readers not to gate on it. Filling it cost the write floor a role resolution per governed
 * write, to produce a field that could only ever be misused.
 */
export interface WorldState {
    readonly tenant_name: string;
    readonly user_name: string;
    /**
     * Who the actor is as an OWNER (`ownerIdOf`), which is what an owner-scoped predicate
     * compares a witness to. `user_name` cannot be: every channel party carries the same one.
     * `null` for an actor that identifies nobody, whose owner-scoped predicates see no row.
     */
    readonly owner: OwnerId | null;
    readonly entities: Record<string, EntitySnapshot>;
    readonly timestamp: Date;
}

export interface SuppressedAction {
    action_name: string;
    reason: string;
}

export interface ActionEnvelope {
    actions: EnvelopeAction[];
    /** What was HIDDEN, and why: not authorized or a precondition unmet. */
    suppressed: SuppressedAction[];
    world_state: WorldState;
}

/**
 * One action the envelope offers, with the only verdict the envelope computes about it.
 *
 * This was `ScoredAction`, and it carried a `score` plus the six-dimension breakdown that
 * produced it. Both were retired: the score reached no trace, receipt, prompt, column or
 * published type, and the two things this envelope actually uses — whether the preconditions
 * are met, and why not — come from `evaluatePreconditions`, which stands on its own.
 */
export interface EnvelopeAction {
    action: ActionDefinitionRuntime;
    preconditions_met: boolean;
    reason?: string;
}

// ---------------------------------------------------------------------------
// Planning Layer
// ---------------------------------------------------------------------------


export interface ActionStep {
    action: ActionDefinitionRuntime;
    parameters?: Record<string, unknown>;
    depends_on?: number[];
}

export interface ActionPlan {
    steps: ActionStep[];
    reasoning?: string;
}

export interface ReasoningStrategy {
    resolve(
        input: string,
        worldState: WorldState,
        envelope: ActionEnvelope,
    ): Promise<ActionPlan>;
}
