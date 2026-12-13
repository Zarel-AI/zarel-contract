// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Gatekeeper types.
 *
 * This module was `scoring.ts` and carried the TQS/TRI breakdowns and the scoring weight
 * vector beside these two. All three were retired: nothing reported the score, the
 * platform manufactured it, and its last consumer was a comparison against a threshold no
 * declared action could reach. What is left is what the gate actually decides with, so the
 * module is named for that.
 */

export interface PreconditionResult {
    met: boolean;
    operator: string;
    reason?: string;
    /**
     * Set when the precondition could not be DECIDED: no witness answered it, and the field it
     * reads — a read-computed one — could not be computed on these records. It is then not met,
     * and recorded with the verdict as the cause, so the refusal names what was not known rather
     * than reading as a fact about the world. `record_ids` names the first of them; `count` is
     * how many there were.
     */
    unresolved?: { field: string; record_ids: number[]; count: number };
}


export interface GatekeeperDecision {
    allowed: boolean;
    reason?: string;
    failed_preconditions?: PreconditionResult[];
}
