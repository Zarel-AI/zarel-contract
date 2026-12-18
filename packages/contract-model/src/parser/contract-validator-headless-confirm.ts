// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A confirm a headless flow can reach must have someone who can decide it.
 *
 * A guard that asks a human, and a `trigger.type: headless` run has none present, so its
 * write is HELD instead: the run raises an approval request, waits, and carries the write out once
 * a holder of the guard's deciders approves it. So reaching a confirm is no longer an error — but
 * reaching one NOBODY could decide is: the request would wait forever, and the run with it. This
 * refuses that contract at publish, where the author can still see why.
 *
 * Who decides is ONE derivation, `rolesDecidingApproval` (the runtime's is `approvalDecidingRoles`):
 * the roles granted `approve` on the guard; never `public` or `owner`.
 * A check that is not `approved_by: others` has no decider: asking everyone is not an audience.
 *
 * A step reaches a confirm when its `action:`:
 *   1. invokes an action whose verb carries a `confirm` check; or
 *   2. writes a `reference[]` field whose only consent is the platform's default, which names no role.
 *
 * WHO IS ASKED does not need reading here, and the check that read it (`requiresConfirmationFrom`,
 * statically) was deleted with the refusal it served. A guard nobody could decide has confirmers
 * within `{owner, public}`, or none: none asks everyone, `public` is every run's role, and `owner`
 * cannot be ruled out for a record no contract can name. So such a guard ALWAYS asks the run, and
 * whether it asks is never what decides the refusal.
 *
 * Not modelled: a check's `expression` and a step's `condition`. Both narrow WHEN, and a run that can
 * reach the confirm under some data will reach it under that data.
 */

import { hasKey, isPlainObject, ownValue } from '@zarel-ai/core';
import { rolesDecidingApproval, type ApprovalSubject, type AuthorizationConfig } from '../domain/types/authorization.js';
import type { CheckTrigger } from '../domain/types/schema.js';
import { asksAHuman } from './approval-schemas.js';
import type { FlowShape } from './contract-validator-flow.js';
import { listGuardedBy, listsLeftToTheDefault } from './removal-consent.js';

type Entity = FlowShape['entities'][number];

/** Whether a step's value for a list could take an element out: anything but an absent value or a bare `connect`. */
function mayRemove(value: unknown): boolean {
    if (value === undefined) return false;
    return !(isPlainObject(value) && Object.keys(value).every((key) => key === 'connect'));
}

/**
 * Whether nobody could decide the write a guard holds: it is not `approved_by: others` (an `actor` confirmation has nobody to ask in a
 * headless run), or no role holds an `approve` grant that names it.
 */
function undecidable(
    guard: { readonly approved_by?: string | undefined },
    authorization: AuthorizationConfig | undefined,
    entity: string,
    subject: ApprovalSubject,
): boolean {
    return guard.approved_by !== 'others' || rolesDecidingApproval(authorization, entity, subject).length === 0;
}

function isTemplate(value: unknown): boolean {
    return typeof value === 'string' && value.includes('{{');
}

/** The verbs and field updates a check runs on, with the transitions it asks on set apart: a transition trigger is judged by what the step sets. */
function triggersOf(check: { readonly on: ReadonlyArray<CheckTrigger> }): { readonly verbs: readonly string[]; readonly transitions: readonly string[] } {
    const verbs = new Set<string>();
    const transitions: string[] = [];
    for (const trigger of check.on) {
        if (typeof trigger === 'string') verbs.add(trigger);
        else if ('transition' in trigger) transitions.push(trigger.transition);
        else verbs.add('update');
    }
    return { verbs: [...verbs], transitions };
}

/** `<field>.<from>-><to>`, read once: the field a transition check is on and the state it leads to. */
function targetOfRef(ref: string): { readonly field: string; readonly to: string } {
    const dot = ref.indexOf('.');
    return { field: ref.slice(0, dot), to: ref.slice(ref.indexOf('->') + 2) };
}

function stepFindings(entity: Entity, authorization: AuthorizationConfig | undefined, verb: string, input: Readonly<Record<string, unknown>>): string[] {
    const found: string[] = [];
    for (const check of entity.checks ?? []) {
        // A removal consent the loader derived is judged below, as the list it guards (`listsLeftToTheDefault`).
        if (!asksAHuman(check) || listGuardedBy(check) !== undefined) continue;
        const { verbs } = triggersOf(check);
        if (!verbs.includes(verb)) continue;
        if (undecidable(check, authorization, entity.name, { check: check.name })) {
            found.push(`check '${entity.name}.${check.name}' asks for every ${verb}, and no role is granted \`approve\` on it to decide it`);
        }
    }
    if (verb !== 'update') return found;
    const writtenLists = entity.fields.filter((field) => field.type === 'reference[]' && field.compute === undefined && mayRemove(ownValue(input, field.name)));
    for (const list of listsLeftToTheDefault(entity, writtenLists.map((field) => field.name))) {
        found.push(`'${entity.name}.${list}' is written, a removal from it asks for consent, and no \`confirm\` check of the contract on that field names a role to decide it`);
    }
    for (const check of entity.checks ?? []) {
        if (!asksAHuman(check) || !undecidable(check, authorization, entity.name, { check: check.name })) continue;
        for (const ref of triggersOf(check).transitions) {
            const { field, to } = targetOfRef(ref);
            if (!hasKey(input, field)) continue;
            const value = ownValue(input, field);
            if (isTemplate(value)) {
                found.push(`'${entity.name}.${field}' is set from a template and has a transition check ('${check.name}') no role could decide`);
            } else if (String(value) === to) {
                found.push(`'${entity.name}.${field}' is set to '${to}', and the check '${check.name}' on '${ref}' has no role granted \`approve\` on it to decide it`);
            }
        }
    }
    return found;
}

/**
 * One message per (flow, step) that reaches a confirm nobody could decide. Empty when no headless
 * flow does. Never throws — the caller raises these as errors.
 */
export function validateHeadlessFlowConfirms(contract: FlowShape): string[] {
    const errors: string[] = [];
    const actions = new Map((contract.actions ?? []).map((a) => [a.name, a]));
    const entities = new Map(contract.entities.map((e) => [e.name, e]));
    for (const flow of contract.flows ?? []) {
        if (flow.trigger.type !== 'headless') continue;
        for (const step of flow.steps) {
            const action = step.action === undefined ? undefined : actions.get(step.action);
            // The write is the action's tool (`<verb>_<action.entity>`).
            const entity = action ? entities.get(action.entity) : undefined;
            if (!action || !entity) continue;
            for (const finding of stepFindings(entity, contract.authorization, action.type, step.input)) {
                errors.push(
                    `Flow '${flow.name}' is headless, but step '${step.name}' (action '${action.name}') reaches a `
                    + `confirm nobody could decide: ${finding}. A headless run has no one present to ask, so its `
                    + 'write is held for an approval request, decided by a holder of an `approve` grant that names the guard '
                    + '— never `public` or `owner`. Declare `approved_by: others` on the guard and grant a role `approve` on it, or make the flow conversational.',
                );
            }
        }
    }
    return errors;
}
