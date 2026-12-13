// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Read/list governance advisories.
 *
 * Reads and lists are NOT gated at the deterministic write floor, so gate-only
 * governance declared on them is enforced nowhere. `preconditions`,
 * however, DO have cognitive-plane consumers even on read verbs (scoring
 * precondition penalties, the prompt) — so they are NOT rejected, but
 * surfaced as high-severity advisories so the author knows the declaration is
 * advisory-in-the-cognitive-plane, not runtime-enforced.
 *
 * Warnings are returned (not thrown); the parser logs them.
 */

import type { SystemContract } from './contract-schema.js';

export interface ReadListGovernanceWarning {
    readonly action_name: string;
    readonly rule: 'preconditions-on-read';
    readonly message: string;
}

export function checkReadListGovernance(contract: SystemContract): ReadListGovernanceWarning[] {
    if (!contract.actions || contract.actions.length === 0) return [];

    const warnings: ReadListGovernanceWarning[] = [];
    for (const action of contract.actions) {
        if (action.type !== 'read' && action.type !== 'list') continue;

        const advisory = (rule: ReadListGovernanceWarning['rule'], member: string): void => {
            warnings.push({
                action_name: action.name,
                rule,
                message:
                    `Action '${action.name}' (${action.type}): \`${member}\` is advisory on a read verb — ` +
                    'it is consumed only in the cognitive plane (envelope suppression / prompt), ' +
                    'NOT enforced at the deterministic write floor. Declare it deliberately or remove it.',
            });
        };

        if (action.preconditions && action.preconditions.length > 0) advisory('preconditions-on-read', 'preconditions');
    }
    return warnings;
}
