// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { declaredVisibility } from './domain/model-visibility.js';
import type { EntityWithDetails, PolicyAction } from './domain/types/index.js';
import { iterateGrants } from './domain/types/index.js';
import type { LocalizedContent } from './domain/types/localized-content.js';
import type { SystemContract } from './parser/index.js';

interface ProjectedEntityPolicy {
    readonly role: string;
    readonly action: PolicyAction;
    readonly fields?: ReadonlyArray<string>;
    readonly conditions?: Record<string, unknown>;
    readonly transitions?: ReadonlyArray<string>;
    readonly checks?: ReadonlyArray<string>;
}

// Every record carries `i18n: LocalizedContent`. The structural-only
// YAML converter emits empty maps; the semantic-merger pipeline populates
// them from `.i18n.<locale>.yaml` siblings before persistence.
const EMPTY_I18N: LocalizedContent = Object.freeze({}) as LocalizedContent;

export function convertContractEntitiesFromYAML(
    systemContract: SystemContract,
    userName: string,
    tenantNameOverride?: string,
): EntityWithDetails[] {
    const tenantName = tenantNameOverride ?? systemContract.metadata.name ?? '';
    // Record authz lives in the role-centric block as `records/<entity>`;
    // project it back onto each entity's `policies` for the runtime enforcement shape.
    const runtimeEntityPolicies = new Map<string, ProjectedEntityPolicy[]>();
    for (const grant of iterateGrants(systemContract.authorization ?? [])) {
        if (grant.kind !== 'records') continue;
        const list = runtimeEntityPolicies.get(grant.name) ?? [];
        list.push({
            role: grant.role,
            action: grant.action as PolicyAction,
            fields: grant.fields,
            conditions: grant.when as Record<string, unknown> | undefined,
            transitions: grant.transitions,
            checks: grant.checks,
        });
        runtimeEntityPolicies.set(grant.name, list);
    }

    return systemContract.entities.map((entity: SystemContract['entities'][number]) => {
        const entityName = entity.name;
        const projectedPolicies = runtimeEntityPolicies.get(entityName) ?? [];
        return {
            tenant_name: tenantName,
            name: entityName,
            i18n: EMPTY_I18N,
            display_field: entity.display_field, // Entity primary label field
            semantic_triggers: entity.semantic_triggers,
            tool_hints: entity.tool_hints,
            ...(entity.default_sort ? { default_sort: entity.default_sort } : {}),
            ...(entity.data_subject ? { data_subject: true } : {}),
            ...(entity.subject_field ? { subject_field: entity.subject_field } : {}),
            ...(entity.sync ? { sync: entity.sync } : {}),
            ...(entity.seed_owned ? { seed_owned: true } : {}),
            is_active: true,
            created_by: userName,
            created_at: new Date(),
            updated_at: new Date(),
            fields: entity.fields.map((field: SystemContract['entities'][number]['fields'][number], fieldIndex) => ({
                tenant_name: tenantName,
                entity_name: entityName,
                name: field.name,
                i18n: EMPTY_I18N,
                field_type: field.type,
                is_required: field.required || false,
                default_value: field.default as unknown,
                config: field.config as Record<string, unknown> | undefined,
                options: field.options,
                references: field.references,
                display_field: field.display_field, // Per-reference display override
                constraints: field.constraints as Record<string, unknown> | undefined,
                compute: field.compute
                    ? { expression: field.compute.expression, strategy: field.compute.strategy, cache: field.compute.cache }
                    : undefined,
                transitions: field.transitions, // Field-level state transitions
                ...(field.binding ? { binding: field.binding } : {}),
                ...(field.personal ? { is_personal: true } : {}),
                ...(declaredVisibility(field.model) ? { model_visibility: declaredVisibility(field.model) } : {}),
                position: fieldIndex,
                is_active: true,
                created_by: userName,
                created_at: new Date(),
                updated_at: new Date(),
            })),
            policies: projectedPolicies.map((policy) => ({
                tenant_name: tenantName,
                entity_name: entityName,
                role: policy.role,
                action: policy.action,
                fields: policy.fields ? [...policy.fields] : undefined,
                conditions: policy.conditions,
                ...(policy.transitions ? { transitions: [...policy.transitions] } : {}),
                ...(policy.checks ? { checks: [...policy.checks] } : {}),
                i18n: EMPTY_I18N,
                is_active: true,
                created_by: userName,
                created_at: new Date(),
                updated_at: new Date(),
            })),
            checks: entity.checks, // Entity-level write-time cross-field/cross-record verdicts (carried as-is)
        };
    });
}
