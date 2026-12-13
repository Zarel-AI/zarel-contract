// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Action hygiene warnings.
 *
 * Soft checks that catch the common drift case where an action declares a
 * `precondition` that exactly mirrors an entity-layer invariant. The action
 * declaration is then load-bearing twice; cleaning the action level keeps a
 * single source of truth.
 *
 * Warnings are returned (not thrown). Callers decide how to surface them — the
 * default consumer (`contract-parser`) logs them through `createLogger`. The
 * function never throws; hard errors live in `contract-validator-action-surface`.
 */

import type { SystemContract } from './contract-schema.js';

export interface ActionHygieneWarning {
    readonly action_name: string;
    readonly rule: 'precondition-duplicates-fk';
    readonly message: string;
}

export function checkActionHygiene(contract: SystemContract): ActionHygieneWarning[] {
    const warnings: ActionHygieneWarning[] = [];
    if (!contract.actions || contract.actions.length === 0) return warnings;

    // Index entity fields for quick lookup.
    const fieldsByEntity = new Map<string, Map<string, typeof contract.entities[number]['fields'][number]>>();
    for (const entity of contract.entities) {
        const fields = new Map<string, typeof entity.fields[number]>();
        for (const field of entity.fields) {
            fields.set(field.name, field);
        }
        fieldsByEntity.set(entity.name, fields);
    }

    for (const action of contract.actions) {
        const actionEntityFields = fieldsByEntity.get(action.entity);

        for (const pre of action.preconditions ?? []) {
            // Rule (b): entity_exists against an entity that the action's underlying
            // entity references via a foreign-key field.
            if (pre.op === 'entity_exists' && pre.entity && actionEntityFields) {
                const fkTargets = new Set<string>();
                for (const f of actionEntityFields.values()) {
                    if ((f.type === 'reference' || f.type === 'reference[]') && f.references) {
                        fkTargets.add(f.references);
                    }
                }
                if (fkTargets.has(pre.entity)) {
                    warnings.push({
                        action_name: action.name,
                        rule: 'precondition-duplicates-fk',
                        message:
                            `Action '${action.name}': precondition 'entity_exists' on '${pre.entity}' ` +
                            `duplicates the foreign-key reference from '${action.entity}' to '${pre.entity}'. ` +
                            'Referential integrity is enforced on every write. ' +
                            'Recommend removing the action-level precondition.',
                    });
                }
            }
        }
    }

    return warnings;
}
