// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Zod schemas for the tool-catalog type surface.
 *
 * Mirrors the types in `../domain/types/tool-catalog.ts` and adds a
 * collision-detection `superRefine` for the V1 scope (entity-CRUD ∪
 * state-machine). Flow-tool / external-MCP-tool collision checks are
 * explicitly deferred — the `TenantToolCatalog` surface does not yet
 * carry those fields.
 */

import { z } from 'zod';
import { entityCrudToolNames } from '../domain/types/tool-catalog.js';
import { POLICY_ACTIONS } from '../domain/types/permission.js';
import { DefaultSortSchema } from '../parser/entity-schemas.js';
import { actionAliasSource, toolNameCollisions, asRecordVerb, recordToolName, type ToolNameEmission } from './mcp-tool-names.js';

// Read from the one declaration rather than re-spelling the seven: a hand-copied enum beside a
// hand-written union is two lists that must agree, and nothing made them.
const PolicyActionSchema = z.enum(POLICY_ACTIONS);

// ============================================================================
// FIELD + ACTION + ENTITY SCHEMAS (mirrors domain/types/tool-catalog.ts)
// ============================================================================

const ActionToolDefinitionSchema = z.object({
    action: PolicyActionSchema,
    roles: z.array(z.string()),
    fields: z.array(z.string()).optional(),
});

const FieldToolDefinitionSchema = z.object({
    name: z.string().min(1),
    label: z.string().optional(),
    description: z.string().optional(),
    type: z.string().min(1),
    required: z.boolean(),
    config: z.record(z.string(), z.unknown()).optional(),
    options: z.array(z.string()).optional(),
    default: z.unknown().optional(),
    references: z.string().optional(),
    constraints: z.record(z.string(), z.unknown()).optional(), // Value conformance (`unique` absorbs is_unique)
    compute: z.object({
        expression: z.string(),
        strategy: z.enum(['write', 'read']),
        cache: z.boolean(),
    }).optional(),
    governed: z.object({ initial: z.string() }).optional(),
});

const EntityToolDefinitionSchema = z.object({
    name: z.string().min(1),
    label: z.string(),
    description: z.string().optional(),
    actions: z.array(ActionToolDefinitionSchema),
    fields: z.array(FieldToolDefinitionSchema),
    default_sort: DefaultSortSchema.optional(),
});

// ============================================================================
// TRANSITION TOOL DESCRIPTOR
// ============================================================================

export const TransitionSchema = z.object({
    from: z.string().min(1),
    to: z.string().min(1),
    requires_reason: z.boolean().optional(),
});

const GovernedTransitionSchema = TransitionSchema.extend({
    roles: z.array(z.string().min(1)).readonly(),
    actions: z.array(z.string().min(1)).readonly().optional(),
});

export const TransitionToolDescriptorSchema = z.object({
    entity_name: z.string().min(1),
    field_name: z.string().min(1),
    request_tool_name: z.string().min(1),
    list_pending_tool_name: z.string().min(1),
    target_states: z.array(z.string().min(1)).readonly(),
    transitions: z.array(GovernedTransitionSchema).readonly(),
    roles_union: z.array(z.string().min(1)).readonly(),
    // Pseudo-role visibility flags (kept in sync
    // with TransitionToolDescriptor in domain/types/tool-catalog.ts).
    visible_to_public: z.boolean(),
    visible_to_owner: z.boolean(),
    field_label: z.string().optional(),
    field_description: z.string().optional(),
    inspect: z.boolean(),
});

// ============================================================================
// TENANT TOOL CATALOG — base + collision superRefine
// ============================================================================

const TenantToolCatalogBaseSchema = z.object({
    tenant_name: z.string().min(1),
    entities: z.array(EntityToolDefinitionSchema),
    transitions: z.array(TransitionToolDescriptorSchema),
    // The pairs an exposed action alias serves, whose generic tool is never registered.
    // Optional, and its absence means "none", which is the behaviour that refuses MORE.
    aliased_record_pairs: z.array(z.object({
        entity: z.string().min(1),
        verb: z.string().min(1),
        alias_name: z.string().min(1),
    })).optional(),
});

/**
 * Tenant-catalog collision detection.
 *
 * V1 scope: entity-CRUD and state-machine tool-name sources only.
 * Emits one `custom` issue per colliding name, with both sources named.
 * Flow-tool / external-MCP-tool sources are explicitly deferred.
 */
export const TenantToolCatalogSchema = TenantToolCatalogBaseSchema.superRefine((catalog, ctx) => {
    // THE RULE IS `toolNameCollisions`, NOT THIS FUNCTION. What lives here is the
    // CATALOGUE-shaped emission list; the publish path composes the same names from a contract
    // and calls the same rule, so the author is refused before the reader is. Two seams answering
    // "do these names collide?" was the shape this replaced.
    //
    // AND THE ALIAS EXEMPTION, AT THIS END TOO. `mcp-server`'s registrar computes
    // `genericPairs = grantedRecordPairs \ aliasedPairs`, so a pair an exposed action alias
    // serves has NO generic tool registered and cannot collide with anything. Honouring it at
    // the publish seam alone would make a contract that publishes clean die here, which is
    // precisely that two-seam defect, arriving from the other direction.
    //
    // FILTERED BY NAME, WITHIN THE ENTITY, rather than by rebuilding the per-verb walk.
    // `entityCrudToolNames` keeps five explicit branches on purpose — collapsing them to a
    // filter+map makes `lint-retrieval-does-not-confer-discovery`'s mutation of the `list` branch
    // UNEXPRESSIBLE — so this composes the withheld NAME from the pair and removes that, leaving
    // the sibling gate something it can still fail on.
    const replacedByAlias = new Map<string, string[]>();
    for (const pair of catalog.aliased_record_pairs ?? []) {
        const verb = asRecordVerb(pair.verb);
        if (verb === undefined) continue;
        // EVERY alias on the pair. Keyed one-per-pair, two exposed actions on one `(entity, verb)`
        // kept only the last, and the registrar registers both — see `aliasedRecordPairs`.
        const generic = recordToolName(pair.entity, verb);
        const names = replacedByAlias.get(generic);
        if (names) names.push(pair.alias_name); else replacedByAlias.set(generic, [pair.alias_name]);
    }

    const emissions: ToolNameEmission[] = [];
    for (const entity of catalog.entities) {
        for (const name of entityCrudToolNames(entity)) {
            // REPLACED, NOT DROPPED. `validateActionSurface` exempts an action named after the
            // generic it replaces, so an alias may carry that exact string; dropping the emission
            // would erase a name `registerActionAliasTools` still registers, beside a
            // state-machine tool of the same name. Emitting the ALIAS keeps this census equal to
            // what is registered — identical to before where the alias is self-named.
            const aliases = replacedByAlias.get(name);
            if (aliases !== undefined) {
                for (const alias of aliases) emissions.push({ name: alias, source: actionAliasSource(alias) });
                continue;
            }
            emissions.push({ name, source: `entity-crud:${entity.name}` });
        }
    }
    for (const d of catalog.transitions) {
        const source = `state-machine:${d.entity_name}.${d.field_name}`;
        emissions.push({ name: d.request_tool_name, source });
        emissions.push({ name: d.list_pending_tool_name, source });
    }

    for (const c of toolNameCollisions(emissions)) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Tool name "${c.name}" is emitted by multiple sources: ${c.sources.join(', ')}.`,
            path: ['transitions'],
            params: { collision: { name: c.name, sources: [...c.sources] } },
        });
    }
});
