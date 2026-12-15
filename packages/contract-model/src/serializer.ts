// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';
import { stringify } from 'yaml';
import { ValidationError } from '@zarel-ai/core';
import { isExclusiveCheck, isLimitCheck, type Check } from './domain/types/schema.js';
import { EntityWithDetails, ActionDefinition, AuthorizationConfig, iterateGrants, buildAuthorizationConfig } from './domain/types/index.js';
import type { FlowCapabilityDefinition, FlowDefinition, FlowConstraintDefinition, SchemaDeclaration, EventRule } from './domain/types/flow.js';
import type { QuotaEntry, TenantBranding } from './domain/types/tenant-contract.js';
import type { ScheduleDeclaration } from './parser/schedule-schemas.js';
import type { IdentityConfig } from './parser/identity-schema.js';
import type { McpServerAuth } from './parser/mcp-server-schemas.js';
import { TRANSITION_ARROW } from './parser/transition-ref-schema.js';
import { OPERATION_OUTCOME_ROLE, withoutDerived } from './parser/derive-operation-edges.js';
import { FieldBindingSchema, type EntityProperty, type FieldProperty } from './parser/entity-schemas.js';
import type { FieldBinding } from './domain/types/binding.js';
import { SystemContract, ContractParser, LLMProviderConfigSchema, EmbeddingsConfigSchema, PaymentsConfigSchema, MergeableTreatmentSchema, ProfileSchema, RailsSchema, requiresPersonalClassification, type ValidateContractOptions } from './parser/index.js';
import { extractRolesFromPolicies } from './serializer-roles.js';
import {
    parseContract,
    extractTreatmentFromYAML,
    extractAgentSurfaceFromYAML,
    extractActionsFromYAML,
    validateYAMLContent,
} from './serializer-extractors.js';
import { diffSchemas } from './serializer-diff.js';
import { convertContractEntitiesFromYAML } from './serializer-yaml-import.js';

/** A field binding as the contract writes it: the block names its kind. The inverse of {@link FieldBindingSchema}'s transform. */
export function bindingAsWritten(binding: FieldBinding): z.input<typeof FieldBindingSchema> {
    if ('bind' in binding) return { kind: 'bind', from: binding.bind };
    if ('assert' in binding) return { kind: 'assert', rule: binding.assert };
    if ('immutable_after_set' in binding) return { kind: 'immutable' };
    // A kind `FieldBinding` gains and this does not write is a compile error here, not a binding exported as another.
    const unwritten: never = binding;
    return unwritten;
}

/** A check as a contract writes it: a window limit or an exclusion names its `kind`, which a guard (the default) leaves out. */
function checkAsWritten(check: Check): Record<string, unknown> {
    // A trigger is written as the block its `kind` names: the parsed form keeps a bare verb and a kind-less
    // `{ transition }` / `{ update }`, the contract spells `{ kind: verb, verb }`, `{ kind: transition, transition }` and `{ kind: update, update }`.
    const on = check.on.map((t) => {
        if (typeof t === 'string') return { kind: 'verb', verb: t };
        return 'transition' in t ? { kind: 'transition', transition: t.transition } : { kind: 'update', update: t.update };
    });
    if (isLimitCheck(check)) return { kind: 'limit', ...check, on };
    if (isExclusiveCheck(check)) return { kind: 'exclusive', ...check, on };
    return { ...check, on };
}

/**
 * Flatten the transport grouping into the contract's ROOTS. `profiles`
 * and `rails` belong INSIDE `treatment` — a profile is a partial override of the
 * baseline and the rails are its non-overridable half — so they are folded there
 * rather than emitted as siblings. Absent members emit nothing, so a contract that
 * declares none of them round-trips without empty roots appearing.
 */
function spreadAgentSurface(surface: AgentSurfaceConfig): Record<string, unknown> {
    const { treatment, profiles, rails, ...roots } = surface;
    const treatmentNode = {
        ...(treatment ?? {}),
        ...(profiles ? { profiles } : {}),
        ...(rails ? { rails } : {}),
    };
    return {
        ...Object.fromEntries(Object.entries(roots).filter(([, v]) => v !== undefined)),
        ...(Object.keys(treatmentNode).length > 0 ? { treatment: treatmentNode } : {}),
    };
}
/**
 * The flattened agent-surface roots the exporter and importer exchange.
 * `runtime` is gone — this is a TRANSPORT shape grouping seven top-level roots,
 * not a nesting level in the authored document.
 */
export interface AgentSurfaceConfig {
    // `llm` is the ENGINE. The conversation treatment is `treatment` (baseline
    // fields inline) + `treatment.profiles[]` (overrides) + `treatment.rails`
    // (the non-overridable half). `timezone` is a tenant singleton serving the
    // DATA MODEL, not agent configuration.
    llm?: z.infer<typeof LLMProviderConfigSchema>;
    // The embeddings catalog, sibling of `llm`. It emits
    // `services[]` and nothing else — the singleton it replaced had no tunables
    // to keep, so there is no JSONB remainder beside the rows.
    embeddings?: z.infer<typeof EmbeddingsConfigSchema>;
    // The tenant's payment provider accounts, `services[]` and nothing else.
    payments?: z.infer<typeof PaymentsConfigSchema>;
    treatment?: z.infer<typeof MergeableTreatmentSchema>;
    profiles?: Array<z.infer<typeof ProfileSchema>>;
    timezone?: string;
    // A tenant singleton, like `timezone`: the recovery method kinds the tenant offers.
    identity?: IdentityConfig;
    // A tenant singleton: whether a decided approval request reaches the person who raised it.
    rails?: z.infer<typeof RailsSchema>;
    // External MCP server declarations, flattened to YAML
    // mcp_servers from contract."mcp_servers" + contract."mcp_servers/allowed_tools".
    mcp_servers?: Array<{
        namespace: string;
        transport: 'http' | 'stdio';
        url?: string;
        auth: McpServerAuth;
        trust_level: 'trusted' | 'advisory' | 'untrusted';
        timeout_ms?: number;
        retry?: Record<string, unknown>;
        allowed_tools: Array<{
            name: string;
            description?: string;
            preconditions?: unknown[];
            checks?: unknown[];
        }>;
    }>;
    // The tenant's own channel declarations, flattened to YAML `channels`
    // from contract."channels" + contract."channels/templates". Only the AUTHORABLE
    // fields — `delivery_class` and `transport_default_audience` are resolved by the
    // write seam, and `ChannelsSectionSchema` is `.strict()`, so emitting them would
    // make the exported document fail its own re-publish. Contributed (`is_system`)
    // rows are excluded by the loader: they belong to the capability layer.
    channels?: Array<{
        name: string;
        transport?: string;
        audience?: 'human' | 'machine';
        modality?: 'synchronous' | 'asynchronous';
        templates?: Array<{
            id: string;
            version: number;
            body: string;
            variables?: Array<{ name: string; example?: string }>;
            category?: 'utility' | 'marketing' | 'authentication';
        }>;
    }>;
    // The `quotas` root as exported from contract."quotas". Typed by `QuotaEntry` itself: a
    // hand-written copy here had already lost two members (the chaining bound and
    // `composite_write`) while the exporter kept emitting them.
    quotas?: ReadonlyArray<QuotaEntry>;
}

export interface FlowSections {
    capabilities?: FlowCapabilityDefinition[];
    schemas?: SchemaDeclaration[];
    flows?: FlowDefinition[];
    constraints?: FlowConstraintDefinition[];
    events?: {
        rules?: EventRule[];
    };
    schedules?: ScheduleDeclaration[];
}

/**
 * Service for serializing and deserializing schemas to/from YAML
 */
export class EntitySerializer {
    /**
     * Serialize a database schema to YAML format (compatible with existing parser)
     */
    static toYAML(
        schema: EntityWithDetails,
        // Metadata block round-trips `domain` + `branding` (UI-only
        // tenant identity) when supplied — the whole object is written below.
        appMetadata?: { name: string; version?: string; domain?: string; branding?: TenantBranding },
        _assistant?: unknown,
        agentSurface?: AgentSurfaceConfig,
        actions?: ActionDefinition[],
        roles?: SystemContract['roles'],
        flowSections?: FlowSections,
        authorization?: AuthorizationConfig,
    ): string {
        const resolvedAuthorization = EntitySerializer.buildAuthorization([schema], flowSections, authorization, roles);
        // Convert database schema to SystemContract format
        const systemContract = {
            spec_version: appMetadata?.version || '1.0',
            // Tenant `label` is semantic — lives in the
            // sibling `*.i18n.<locale>.yaml` file under `metadata`. Structural
            // metadata block carries identifier/version/domain only.
            metadata: appMetadata || {
                name: schema.tenant_name,
            },
            roles: roles ?? extractRolesFromPolicies(schema.policies),
            entities: [this.convertToYamlEntity(schema)],
            ...(resolvedAuthorization ? { authorization: resolvedAuthorization } : {}),
            // The agent surface is emitted as ROOTS, never re-nested under
            // a `runtime:` key. `AgentSurfaceConfig` is a transport grouping for the
            // caller's convenience; spreading it here is what keeps the exported
            // document identical in shape to the authored one, and it is
            // what stops the exporter from writing a key the parser now rejects.
            ...(agentSurface ? spreadAgentSurface(agentSurface) : {}),
            ...(actions?.length ? { actions: actions as SystemContract['actions'] } : {}),
            ...EntitySerializer.buildFlowSections(flowSections),
        } as SystemContract;

        return stringify(systemContract);
    }

    /**
     * Serialize multiple schemas to YAML
     */
    static toYAMLMultiple(
        schemas: EntityWithDetails[],
        appMetadata: { name: string; version?: string; domain?: string; branding?: TenantBranding },
        _assistant?: unknown,
        agentSurface?: AgentSurfaceConfig,
        actions?: ActionDefinition[],
        roles?: SystemContract['roles'],
        flowSections?: FlowSections,
        authorization?: AuthorizationConfig,
    ): string {
        // Use provided roles or reconstruct from policies
        const allPolicies = schemas.flatMap(s => s.policies);
        const resolvedRoles = roles ?? extractRolesFromPolicies(allPolicies);
        const resolvedAuthorization = EntitySerializer.buildAuthorization(schemas, flowSections, authorization, resolvedRoles);

        const systemContract = {
            spec_version: appMetadata.version || '1.0',
            metadata: appMetadata,
            roles: resolvedRoles,
            entities: schemas.map(s => this.convertToYamlEntity(s)),
            ...(resolvedAuthorization ? { authorization: resolvedAuthorization } : {}),
            // The agent surface is emitted as ROOTS, never re-nested under
            // a `runtime:` key. `AgentSurfaceConfig` is a transport grouping for the
            // caller's convenience; spreading it here is what keeps the exported
            // document identical in shape to the authored one, and it is
            // what stops the exporter from writing a key the parser now rejects.
            ...(agentSurface ? spreadAgentSurface(agentSurface) : {}),
            ...(actions?.length ? { actions: actions as SystemContract['actions'] } : {}),
            ...EntitySerializer.buildFlowSections(flowSections),
        } as SystemContract;

        return stringify(systemContract);
    }

    /**
     * Deserialize YAML to database schema format.
     * Tenant name is extracted from metadata.name in the YAML, or from
     * the optional tenantNameOverride when the YAML has no name field. `options` are the parser's: a
     * document naming a contributed role (a payment edge's `payments`) is handed the names it resolves into.
     */
    static fromYAML(yamlContent: string, userName: string, tenantNameOverride?: string, options: ValidateContractOptions = {}): EntityWithDetails[] {
        const systemContract = ContractParser.parse(yamlContent, options);
        if (!tenantNameOverride && !systemContract.metadata.name) {
            throw new ValidationError([
                'Tenant name is required: provide metadata.name in the YAML or pass tenantNameOverride.',
            ]);
        }
        return convertContractEntitiesFromYAML(systemContract, userName, tenantNameOverride);
    }

    /**
     * Convert database schema to YAML entity format
     */
    private static convertToYamlEntity(schema: EntityWithDetails): SystemContract['entities'][number] {
        // Structural YAML carries only structural fields. Semantic
        // content (label, description, enum value labels, state labels) is
        // emitted to a sibling `<name>.i18n.<locale>.yaml` file by the export
        // pipeline. This method emits the structural slice only.
        // Typed over EVERY property an entity declaration accepts, as its fields are: one the schema gains
        // and this writes nowhere does not compile. An absent or empty one is left out.
        const fields = schema.fields
            .sort((a, b) => a.position - b.position)
            .map(field => EntitySerializer.convertToYamlField(schema, field));
        const entity: Record<EntityProperty, unknown> = {
            name: schema.name,
            display_field: schema.display_field || undefined, // Entity primary label field
            semantic_triggers: schema.semantic_triggers?.length ? schema.semantic_triggers : undefined,
            tool_hints: schema.tool_hints || undefined,
            // Entity-level write-time cross-field/cross-record verdicts, each naming its kind
            checks: schema.checks?.length ? schema.checks.map(checkAsWritten) : undefined,
            // Emitted, or a download-and-republish writes it back as NULL.
            default_sort: schema.default_sort?.length ? schema.default_sort : undefined,
            // ADR-0153 D2. Emitted for the reason `default_sort` is.
            data_subject: schema.data_subject ? true : undefined,
            subject_field: schema.subject_field || undefined,
            sync: schema.sync || undefined,
            seed_owned: schema.seed_owned ? true : undefined,
            // Last, as an exported entity has always read: its fields follow what describes it.
            fields,
        };
        return entity as SystemContract['entities'][number];
    }

    private static convertToYamlField(schema: EntityWithDetails, field: EntityWithDetails['fields'][number]): Record<FieldProperty, unknown> {
        // Typed over EVERY property a field declaration accepts: a property added to the schema and
        // written nowhere here does not compile. `options_from` is consumed at publish into
        // `options`, so it is never written.
        const authoredTransitions = withoutDerived(field);
        const f: Record<FieldProperty, unknown> = {
            name: field.name,
            type: field.field_type,
            required: field.is_required,
            options: field.options,
            options_from: undefined,
            default: field.default_value,
            references: field.references || undefined,
            display_field: field.display_field || undefined,
            config: field.config && Object.keys(field.config).length > 0 ? field.config : undefined,
            constraints: field.constraints && Object.keys(field.constraints).length > 0 ? field.constraints : undefined,
            compute: field.compute || undefined,
            // The transitions an `opens` derives are not authored: a republish derives them again.
            // `payment_kind` is what the publish resolved, never what the author wrote:
            // the transition schema is strict, so an export carrying it would refuse its own republish.
            // A transition is authored as its `name`; the two states the parser derived from it are not keys.
            transitions: authoredTransitions.length
                ? authoredTransitions.map(({ payment_kind: _resolved, from, to, ...authored }) => ({ ...authored, name: `${from}${TRANSITION_ARROW}${to}` }))
                : undefined,
            // Without it a republished field enforces none of its binding.
            binding: field.binding ? bindingAsWritten(field.binding) : undefined,
            // ADR-0153 D1: a download-and-republish that dropped it would store the value in `data`.
            // Storage holds one boolean, so a stored `false` is the author's written classification of a business value.
            personal: field.is_personal
                ? true
                : requiresPersonalClassification(schema.name, { name: field.name, type: field.field_type, constraints: field.constraints }) ? false : undefined,
            // A republish that dropped it would show the model what the author kept from it.
            model: field.model_visibility || undefined,
        };
        return f;
    }

    /**
     * Extract the parsed SystemContract from YAML content.
     * Uses ContractParser.parse for proper Zod validation.
     */
    static parseContract(yamlContent: string): SystemContract {
        return parseContract(yamlContent);
    }

    /**
     * Extract the baseline treatment from YAML content, as authored.
     */
    static extractTreatmentFromYAML(yamlContent: string): ReturnType<typeof extractTreatmentFromYAML> {
        return extractTreatmentFromYAML(yamlContent);
    }

    /**
     * Extract the agent-surface roots from YAML content.
     * Return type follows the YAML-structural shape from
     * `serializer-extractors.ts`; this is a strict subset of the broader
     * serializer-level `AgentSurfaceConfig` (the latter adds mcp_servers + the
     * flattened child tables). Callers needing the broader shape build it
     * explicitly.
     */
    static extractAgentSurfaceFromYAML(yamlContent: string): ReturnType<typeof extractAgentSurfaceFromYAML> {
        return extractAgentSurfaceFromYAML(yamlContent);
    }
    /**
     * Extract actions from YAML content
     */
    static extractActionsFromYAML(yamlContent: string): ActionDefinition[] {
        return extractActionsFromYAML(yamlContent);
    }

    /**
     * Validate YAML schema before import.
     * Uses ContractParser.parse (Zod) for comprehensive validation.
     */
    static validateYAML(
        yamlContent: string,
        /** See {@link ValidateContractOptions}; forwarded to the parser unchanged. */
        options: ValidateContractOptions = {},
    ): { valid: boolean; errors: string[] } {
        return validateYAMLContent(yamlContent, options);
    }

    /**
     * Generate a diff between two schemas
     */
    static diff(oldSchema: EntityWithDetails, newSchema: EntityWithDetails): {
        added_fields: string[];
        removed_fields: string[];
        modified_fields: string[];
        added_policies: string[];
        removed_policies: string[];
    } {
        return diffSchemas(oldSchema, newSchema);
    }

    private static buildFlowSections(flowSections?: FlowSections): Partial<SystemContract> {
        if (!flowSections) return {};
        const result: Partial<SystemContract> = {};
        if (flowSections.schemas?.length) {
            result.schemas = flowSections.schemas as SystemContract['schemas'];
        }
        if (flowSections.capabilities?.length) {
            result.capabilities = flowSections.capabilities as SystemContract['capabilities'];
        }
        if (flowSections.flows?.length) {
            // Structural YAML carries only structural flow fields; flow
            // descriptions emit to sibling `*.i18n.<locale>.yaml`.
            result.flows = flowSections.flows.map((flow) => ({
                name: flow.name,
                trigger: flow.trigger,
                steps: flow.steps,
                ...(flow.on_completion ? { on_completion: flow.on_completion } : {}),
            })) as SystemContract['flows'];
        }
        if (flowSections.constraints?.length) {
            // Drop the `i18n` field from constraint export; semantic
            // emission lives in the i18n YAML file. The cast intentionally
            // narrows the runtime type back to the YAML structural shape.
            result.constraints = flowSections.constraints.map((c) => ({
                name: (c as { name?: string }).name ?? '',
                type: c.type,
                rule: c.rule,
                enforcement: c.enforcement,
                ...(c.applies_to ? { applies_to: c.applies_to } : {}),
                ...(c.details ? { details: c.details } : {}),
            })) as SystemContract['constraints'];
        }
        if (flowSections.events) {
            if ((flowSections.events.rules?.length ?? 0) > 0) {
                result.events = { rules: flowSections.events.rules } as SystemContract['events'];
            }
        }
        if (flowSections.schedules?.length) {
            result.schedules = flowSections.schedules;
        }
        return result;
    }

    // `authorization` is the role-centric block. Re-emit it canonically
    // (roles by declared order, on-paths by canonical order, per-root action order,
    // default-elision) via the shared engine, dropping grants that target entities
    // or flows absent from this contract (a `flows` filter is a no-op when the
    // contract declares no flows). The return type is the YAML-structural shape.
    private static buildAuthorization(
        schemas: EntityWithDetails[],
        flowSections?: FlowSections,
        authorization?: AuthorizationConfig,
        roles?: SystemContract['roles'],
    ): AuthorizationConfig | undefined {
        if (!authorization) return undefined;
        const entityNames = new Set(schemas.map((schema) => schema.name));
        const flowNames = new Set((flowSections?.flows ?? []).map((flow) => flow.name));
        const grants = [...iterateGrants(authorization)].filter((g) => {
            // The outcome role's grants are derived from the transitions that open an operation, never authored.
            if (g.role === OPERATION_OUTCOME_ROLE) return false;
            if (g.kind === 'records') return entityNames.has(g.name);
            if (g.kind === 'flows') return flowNames.size === 0 || flowNames.has(g.name);
            return true;
        });
        const canonical = buildAuthorizationConfig(grants, { roleOrder: roles?.map((r) => r.name) });
        return canonical.length > 0 ? canonical : undefined;
    }
}
