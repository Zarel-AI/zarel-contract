// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import type { EntityWithDetails } from './domain/types/index.js';

export function diffSchemas(oldSchema: EntityWithDetails, newSchema: EntityWithDetails): {
    added_fields: string[];
    removed_fields: string[];
    modified_fields: string[];
    added_policies: string[];
    removed_policies: string[];
} {
    const oldFieldNames = new Set(oldSchema.fields.map(f => f.name));
    const newFieldNames = new Set(newSchema.fields.map(f => f.name));

    const added_fields = newSchema.fields
        .filter(f => !oldFieldNames.has(f.name))
        .map(f => f.name);

    const removed_fields = oldSchema.fields
        .filter(f => !newFieldNames.has(f.name))
        .map(f => f.name);

    const modified_fields = newSchema.fields
        .filter(newField => {
            const oldField = oldSchema.fields.find(f => f.name === newField.name);
            return oldField && (
                oldField.field_type !== newField.field_type ||
                oldField.is_required !== newField.is_required
            );
        })
        .map(f => f.name);

    const oldPolicyKeys = new Set(
        oldSchema.policies.map(p => `${p.role}:${p.action}`),
    );
    const newPolicyKeys = new Set(
        newSchema.policies.map(p => `${p.role}:${p.action}`),
    );

    const added_policies = newSchema.policies
        .filter(p => !oldPolicyKeys.has(`${p.role}:${p.action}`))
        .map(p => `${p.role}:${p.action}`);

    const removed_policies = oldSchema.policies
        .filter(p => !newPolicyKeys.has(`${p.role}:${p.action}`))
        .map(p => `${p.role}:${p.action}`);

    return {
        added_fields,
        removed_fields,
        modified_fields,
        added_policies,
        removed_policies,
    };
}
