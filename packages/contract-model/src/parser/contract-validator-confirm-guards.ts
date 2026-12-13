// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A go-ahead must be decidable, and a timed transition must be taken by someone.
 *
 * `approved_by: others` holds a write for signatures, and who signs is an `approve` grant naming the check: with none, the held write
 * would wait for ever. A HARD ERROR rather than an advisory warning: an advisory would let the dead config ship.
 */

import { rolesDecidingApproval, rolesTakingTransition, type AuthorizationConfig } from '../domain/types/authorization.js';
import { type CheckTrigger } from '../domain/types/schema.js';
import { asksAHuman } from './approval-schemas.js';
import { transitionRefOf } from './transition-ref-schema.js';
import type { ApprovedBy } from './approval-schemas.js';

/** What the rule reads, of a document and of a stored contract. */
export interface ConfirmGuardShape {
    readonly authorization?: AuthorizationConfig | undefined;
    readonly roles?: ReadonlyArray<{ readonly name: string; readonly assumable?: boolean | undefined }> | undefined;
    readonly entities?: ReadonlyArray<{
        readonly name: string;
        readonly checks?: ReadonlyArray<ConfirmGuardCheck> | undefined;
        readonly fields?: ReadonlyArray<{
            readonly name?: string | undefined;
            readonly transitions?: ReadonlyArray<{ readonly from: unknown; readonly to: unknown; readonly after?: unknown }> | undefined;
        }> | undefined;
    }> | undefined;
    readonly mcp_servers?: ReadonlyArray<{
        readonly namespace: string;
        readonly allowed_tools: ReadonlyArray<{
            readonly name: string;
            readonly checks?: ReadonlyArray<Omit<ConfirmGuardCheck, 'on'>> | undefined;
        }>;
    }> | undefined;
}

interface ConfirmGuardCheck {
    readonly name: string;
    readonly on: ReadonlyArray<CheckTrigger>;
    readonly approved_by?: ApprovedBy | undefined;
}

/** Every decidable-or-not finding of a contract's go-aheads and timed transitions. Never throws — the parser raises these as errors. */
export function validateConfirmGuardHygiene(contract: ConfirmGuardShape): string[] {
    return [...validateTimedTransitionsAreTaken(contract), ...validateApprovalsAreDecidable(contract)];
}

/**
 * A timed transition (`after:`) is taken by the one clock with nobody present, so it is taken AS a role: one whose `update`
 * grant opens the transition and that is a declared role with `assumable: true`, with definer rights, as a flow effect's `as_role` is. A transition
 * no such role takes would sit past its lifetime in its source state, refused every tick.
 */
export function validateTimedTransitionsAreTaken(contract: ConfirmGuardShape): string[] {
    const assumable = new Set((contract.roles ?? []).filter((r) => r.assumable === true).map((r) => r.name));
    const errors: string[] = [];
    for (const entity of contract.entities ?? []) {
        for (const field of entity.fields ?? []) {
            for (const transition of field.transitions ?? []) {
                if (transition.after === undefined) continue;
                const key = `${String(transition.from)}->${String(transition.to)}`;
                // The clock takes it with nobody present: a check asking a person (`approved_by: actor | others`) on it would refuse it
                // every tick, or hold it for signatures nobody was asked for.
                const ref = transitionRefOf(field.name ?? '', String(transition.from), String(transition.to));
                for (const check of entity.checks ?? []) {
                    if (!asksAHuman(check) || !check.on.some((t) => typeof t === 'object' && 'transition' in t && t.transition === ref)) continue;
                    errors.push(`Check '${entity.name}.${check.name}' asks a person on '${ref}', a timed transition (\`after\`) the system takes with nobody present, so the clock could never take it`);
                }
                if (rolesTakingTransition(contract.authorization, entity.name, field.name ?? '', key).some((role) => assumable.has(role))) continue;
                errors.push(
                    `'${entity.name}.${field.name ?? ''}' '${String(transition.from)}' → '${String(transition.to)}' has \`after\` and no role with \`assumable: true\` holds an \`update\` grant that opens it: `
                    + 'the clock takes a timed transition as an assumable role, so it could never be taken',
                );
            }
        }
    }
    return errors;
}

/**
 * A go-ahead nobody can sign is refused: every check declaring `approved_by: others` needs a role granted `approve` on its
 * entity that names it (a grant naming no `checks` names every one). Who signs is the grant alone, so a held write whose approval no role
 * holds would wait for ever. An external tool's check is judged beside its tool's grants (`validateExternalToolCapabilities`).
 */
export function validateApprovalsAreDecidable(contract: ConfirmGuardShape): string[] {
    const errors: string[] = [];
    for (const entity of contract.entities ?? []) {
        for (const check of entity.checks ?? []) {
            if (check.approved_by !== 'others' || rolesDecidingApproval(contract.authorization, entity.name, { check: check.name }).length > 0) continue;
            errors.push(`Check '${entity.name}.${check.name}' declares \`approved_by: others\` and no role is granted \`approve\` on '${entity.name}' naming it, so nobody could sign it. Grant a role \`approve\` (with \`checks: { kind: only, only: [${check.name}] }\`, or \`checks: { kind: all }\` to decide every approval of the entity).`);
        }
    }
    return errors;
}
