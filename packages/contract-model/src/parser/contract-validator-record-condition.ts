// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A `when` NAMES ONE BOOLEAN FIELD OF THE RECORD.
 *
 * `when: is_my_delivery` is the whole condition; the rule is that field, stored or computed. It can only be that when the field:
 *
 *  - is declared by the entity (an unknown name would match nothing, silently);
 *  - is a `boolean`;
 *  - is not `personal`, sealed under its subject's key outside the record.
 *
 * That a field on a `read` or `list` grant compiles to SQL, and what a computed one may read, are the expression pass's
 * (`judgeContractExpressions`), which holds the catalog the lowering needs.
 *
 * The same pass judges that a role granted `approve` on an entity also holds `read` on it (an approver reads what they decide), a grant's `checks:` (an `approve` names checks the entity declares) and its `transitions:`: each `<from>-><to>` names a transition of the entity's own state machine, of a field an `update` grant writes — a
 * field that declares `transitions` — so a grant naming a transition that does not exist, or on an entity with none, would
 * authorize nothing and say it did.
 *
 * Judged over the contract as stored too (`effectiveContractRefusals`), so a granular edit of a field or a grant meets
 * the same rule.
 */

import { ownValue, ValidationError } from '@zarel-ai/core';
import { iterateGrants, isGrantOfKind, type AuthorizationConfig } from '../domain/types/authorization.js';
import { RECORD_CONDITION_KEY, recordConditionIssue, recordConditionOf, transitionConditionsOf } from '../domain/types/authorization-conditions.js';
import { TRANSITION_FIELD_SEPARATOR, transitionRefOf } from './transition-ref-schema.js';

/** What the rule reads of a field. */
interface RecordConditionField {
    readonly name: string;
    readonly type?: string | undefined;
    readonly references?: string | undefined;
    readonly compute?: unknown;
    readonly personal?: boolean | undefined;
    readonly transitions?: ReadonlyArray<{ readonly from: string; readonly to: string }> | undefined;
}

export interface RecordConditionShape {
    readonly entities: ReadonlyArray<{ readonly name: string; readonly fields: ReadonlyArray<RecordConditionField>; readonly checks?: ReadonlyArray<{ readonly name: string }> | undefined }>;
    readonly authorization?: AuthorizationConfig | undefined;
}

/** Why `field` cannot be what a `when` names, a grant's or an event rule's. */
export function whyNotABooleanField(field: Pick<RecordConditionField, 'type' | 'personal'> | undefined): string | undefined {
    if (field === undefined) return 'is not a field of the entity';
    if (field.personal === true) return 'is `personal`, sealed outside the record, where no rule reads it';
    if (field.type !== 'boolean') return `is a '${field.type ?? 'unknown'}' field, not a boolean: \`when\` names the boolean field that IS the rule`;
    return undefined;
}

/** One refusal per grant whose `when` names a field that is no boolean field of its entity, and the rules of approve, transitions and checks. */
export function recordConditionViolations(contract: RecordConditionShape): string[] {
    const entities = new Map(contract.entities.map((entity) => [entity.name, entity]));
    const errors: string[] = [];
    const grants = [...iterateGrants(contract.authorization ?? [])].filter(isGrantOfKind('records'));
    const reads = new Set(grants.filter((g) => g.action === 'read').map((g) => `${g.role}\u0000${g.name}`));
    for (const grant of grants) {
        // A role that decides an approval must be able to read the record it decides on, as config's `approve` needs `read`.
        if (grant.action === 'approve' && !reads.has(`${grant.role}\u0000${grant.name}`)) {
            errors.push(`Role '${grant.role}' holds 'approve' on 'records/${grant.name}' but not 'read': an approver must be able to read what they decide.`);
        }
        // A transition lives inside the field it moves, judged against the entity: an entry names a field that declares a state
        // machine (a bare field is every one of its transitions), a reference names a transition it declares, and an `update` that keeps
        // a state field declares its transitions — there is no default to read.
        const entityFields = entities.get(grant.name)?.fields ?? [];
        const stateFields = new Set(entityFields.filter((f) => (f.transitions ?? []).length > 0).map((f) => f.name));
        const declared = new Set(entityFields.flatMap((f) => (f.transitions ?? []).map((t) => transitionRefOf(f.name, t.from, t.to))));
        for (const entry of grant.transitions ?? []) {
            if (!entry.includes(TRANSITION_FIELD_SEPARATOR)) {
                if (!stateFields.has(entry)) errors.push(`Role '${grant.role}''s '${grant.action}' grant on 'records/${grant.name}' gives '${entry}' \`transitions\`, but '${entry}' is not a field of '${grant.name}' that declares a state machine.`);
            } else if (!declared.has(entry)) {
                errors.push(`Role '${grant.role}''s '${grant.action}' grant on 'records/${grant.name}' says \`transitions: [${entry}]\`, but '${grant.name}' declares no such transition (\`<field>.<from>-><to>\`) in a state machine.`);
            }
        }
        if (grant.action === 'update' && grant.fields != null) {
            for (const field of grant.fields) {
                if (stateFields.has(field) && !(grant.transitions ?? []).some((entry) => entry === field || entry.startsWith(`${field}${TRANSITION_FIELD_SEPARATOR}`))) {
                    errors.push(`Role '${grant.role}''s 'update' grant on 'records/${grant.name}' keeps '${field}', which has a state machine, and declares no \`transitions\` for it: write \`{ field: ${field}, transitions: { kind: all } }\` or the transitions it opens.`);
                }
            }
        }
        // A transition's `when` is a boolean field of the record under the grant's own rule; `ref` was judged declared and written above.
        for (const [ref, field] of Object.entries(transitionConditionsOf(grant.when))) {
            const why = whyNotABooleanField(entities.get(grant.name)?.fields.find((f) => f.name === field));
            if (why !== undefined) errors.push(`Role '${grant.role}''s '${grant.action}' grant on 'records/${grant.name}' says \`transitions: [{ transition: ${ref}, when: ${field} }]\`, but '${field}' ${why}.`);
        }
        const checkNames = new Set((entities.get(grant.name)?.checks ?? []).map((c) => c.name));
        for (const check of grant.checks ?? []) {
            if (checkNames.has(check)) continue;
            errors.push(`Role '${grant.role}''s '${grant.action}' grant on 'records/${grant.name}' says \`checks: [${check}]\`, but '${grant.name}' declares no check of that name.`);
        }
        const condition = recordConditionOf(grant.when);
        if (condition === null) continue;
        if (condition === undefined) {
            errors.push(`Role '${grant.role}''s '${grant.action}' grant on 'records/${grant.name}': ${recordConditionIssue(grant.when === undefined ? undefined : ownValue(grant.when, RECORD_CONDITION_KEY))}.`);
            continue;
        }
        const why = whyNotABooleanField(entities.get(grant.name)?.fields.find((f) => f.name === condition.field));
        if (why !== undefined) errors.push(`Role '${grant.role}''s '${grant.action}' grant on 'records/${grant.name}' says \`when: ${condition.field}\`, but '${condition.field}' ${why}.`);
    }
    return errors;
}

/** {@link recordConditionViolations}, thrown as one `ValidationError`: the publish's form. */
export function validateRecordConditions(contract: RecordConditionShape): void {
    const errors = recordConditionViolations(contract);
    if (errors.length > 0) throw new ValidationError(errors);
}
