// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';
import { ChannelsSectionSchema } from '../schemas/channels.js';
import { uniqueNames } from '../schemas/unique-names.js';
import { SlugSchema } from './common.js';
import { EntitySchema, RoleSchema } from './entity-schemas.js';
import { ActionDefinitionSchema } from './actions-and-process-model-schemas.js';
import { actionNamesOf } from './transition-actions.js';
import { SchemaDeclarationSchema, FlowCapabilityDefinitionSchema, FlowDefinitionSchema, FlowConstraintSchema } from './flow-schemas.js';
import { deriveOperationEdges } from './derive-operation-edges.js';
import { AuthorizationSchema } from './authorization-schemas.js';
import { EventsSectionSchema } from './event-schemas.js';
import { ScheduleSchema } from './schedule-schemas.js';
import { IdentitySchema } from './identity-schema.js';
import {
    LLMProviderConfigSchema,
    EmbeddingsConfigSchema,
    PaymentsConfigSchema,
    TreatmentSchema,
    QuotasConfigSchema,
    TimezoneSchema,
    MetadataSchema,
} from './config-schemas.js';
import { McpServerDeclarationSchema } from './mcp-server-schemas.js';
import { eventRuleReferenceIssues } from './contract-validator-flow.js';
import { validateMcpServersContract } from './mcp-server-validators.js';

export const SystemContractSchema = z.object({
    spec_version: z.string().regex(/^\d+\.\d+$/, 'Must be major.minor (e.g., 1.0)').default('1.0'),
    // metadata + entities are defaulted so overlay/fragment YAMLs (e.g. the
    // owner-bootstrap fragment imported during tenant provisioning) can omit
    // them. The tenant identity falls back to the JWT's `userContext.tenant_name`
    // when `metadata.name` is missing — see ImportUpsertStrategy.
    metadata: MetadataSchema.optional().default({}),
    // Defaulted for the SAME reason as `metadata` and `entities` above, which is why it
    // is no longer the one required section in a schema built to accept fragments.
    // The bootstrap remainder — everything the bootstrap contract declares
    // that the privileged t=0 seed did NOT apply — omits `roles` BY CONSTRUCTION, since
    // `roles` is precisely what that seed writes. Requiring it made that document
    // unparseable, so the bootstrap-baseline apply had never once succeeded and the
    // product's declared baseline reached no tenant at all.
    //
    // `[]` is the parsed form of "no roles", and an absent key parses to it. What an absence MEANS is never decided by the
    // document: the request's `replaces` says whether `roles` is replaced (an absent key then empties it, the owner envelope
    // being `is_system` and kept) or kept as stored (change 13), and the importer reads the document as written to
    // refuse one that carries `roles` the request does not name.
    roles: uniqueNames(z.array(RoleSchema), 'role', 'per tenant').optional().default([]),
    entities: uniqueNames(z.array(EntitySchema), 'entity', 'per tenant').optional().default([]),
    authorization: AuthorizationSchema.optional(),
    // The seven roots the `runtime:` block dissolved into, each named
    // for WHAT it configures rather than WHEN it takes effect. Declared in the
    // canonical section order (see CONTRACT_SECTION_NAMES), which the exporter
    // reuses for byte-stable emission.
    //
    // The LLM ENGINE — provider/model catalog plus global tunables.
    llm: LLMProviderConfigSchema.optional(),
    // A SIBLING root, not a child of `llm`: an embedding model is not an LLM
    // service, and nesting it would assert a containment that does not hold.
    embeddings: EmbeddingsConfigSchema.optional(),
    // The tenant's own accounts with payment providers (`docs/policies/payments.md`): a
    // name, an installed provider and what it is used for. A sibling root like `embeddings`:
    // a provider account is not an LLM service. Its credential is never in the document.
    payments: PaymentsConfigSchema.optional(),
    // The conversation TREATMENT — baseline behaviour + presentation inline,
    // `profiles[]` (the overrides) and `rails` (the non-overridable half).
    treatment: TreatmentSchema.optional(),
    // Tenant-declared communication surfaces; each picks a profile.
    channels: ChannelsSectionSchema.optional(),
    // External MCP servers registered as first-class tool sources.
    mcp_servers: z.array(McpServerDeclarationSchema).max(20).optional(),
    // Per-role consumable caps. `authorization` says WHO may act;
    // `quotas` says HOW MUCH. Access/cost control, not conversation behaviour.
    quotas: QuotasConfigSchema.optional(),
    // A tenant singleton serving the DATA MODEL: zoneless `datetime` field values
    // resolve against it. Not agent configuration, and never profile-overridable
    // — unlike `treatment.locale`, which shapes presentation.
    timezone: TimezoneSchema.optional(),
    // How the tenant's people recover access: the kinds of recovery method it offers.
    // A tenant singleton, like `timezone`; not agent configuration and never projected to the LLM.
    identity: IdentitySchema.optional(),
    // How a decided approval request reaches whoever raised it: one tenant-wide switch, which a
    // transition may override for the requests it raises. A tenant singleton like `identity`.
    actions: z.array(ActionDefinitionSchema).optional(),
    schemas: uniqueNames(z.array(SchemaDeclarationSchema), 'schema', 'per tenant').optional(),
    capabilities: z.array(FlowCapabilityDefinitionSchema).optional(),
    flows: uniqueNames(z.array(FlowDefinitionSchema), 'flow', 'per tenant').optional(),
    constraints: z.array(FlowConstraintSchema).optional(),
    events: EventsSectionSchema.optional(),
    // WHEN something happens: named cadences that `system.event` rules react to as
    // `schedule.fired`. Each reads its cron in its own zone, else the `timezone:` root.
    schedules: uniqueNames(z.array(ScheduleSchema), 'schedule', 'per tenant').optional(),
    // Channels are a ROOT `channels[]`, each
    // picking a `treatment.profiles[]` preset, mirrored `contract."channels"`;
    // namespaces/transports are no longer sections (built-in vocabulary or
    // adapter-declared usage — see config-schemas + channels.ts).
}).strict().superRefine((contract, ctx) => {
    // Channel-name + per-channel template (id, version) uniqueness.
    // Reference validation (transport resolves in built-in ∪ adapters, ceiling
    // roles declared, `profile` resolves) happens at the persistence seam where
    // the full tenant state is known.
    if (contract.channels) {
        const seen = new Map<string, number>();
        contract.channels.forEach((ch, idx) => {
            const prior = seen.get(ch.name);
            if (prior !== undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['channels', idx, 'name'],
                    message: `Duplicate channel name '${ch.name}' (also at channels[${prior}]). Channel names must be unique per tenant.`,
                });
            } else {
                seen.set(ch.name, idx);
            }
            const seenTemplates = new Map<string, number>();
            ch.templates.forEach((tpl, tIdx) => {
                const key = `${tpl.id}@${tpl.version}`;
                const tPrior = seenTemplates.get(key);
                if (tPrior !== undefined) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['channels', idx, 'templates', tIdx],
                        message: `Duplicate template '${key}' on channel '${ch.name}' (also at templates[${tPrior}]).`,
                    });
                } else {
                    seenTemplates.set(key, tIdx);
                }
            });
        });
    }
}).superRefine((contract, ctx) => {
    // Pre-LLM Topic Gate cross-field validation.
    // topic_scope lives under treatment.topic_scope (the baseline treatment).
    const topic = contract.treatment?.topic_scope;
    if (!topic) return;
    const strategy = topic.strategy ?? 'auto_derived';

    // `off` is the soft gate written as off: nothing a strategy reads may ride beside it.
    if (strategy === 'off') {
        for (const key of ['description', 'confidence_threshold', 'off_topic_instruction', 'embedding_service'] as const) {
            if (topic[key] === undefined) continue;
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['treatment', 'topic_scope', key],
                message: `treatment.topic_scope.${key} is refused when strategy is 'off': the soft gate does not run, so nothing would read it.`,
            });
        }
    }

    // `contracts.md` §6: a number in a contract must report or bound something. Under `auto_derived`
    // the confidence is a keyword-overlap ratio our own code computes with fixed weights — no model
    // reports it, and it bounds nothing — so a floor over it is a guess and is refused.
    // `llm_classifier` and `embedding_similarity` threshold a number a model reports or measures.
    if (strategy === 'auto_derived' && topic.confidence_threshold !== undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['treatment', 'topic_scope', 'confidence_threshold'],
            message: 'treatment.topic_scope.confidence_threshold is refused when strategy is \'auto_derived\': its confidence is a keyword ratio the platform computes, which no model reports. Declare it only with \'llm_classifier\' or \'embedding_similarity\'.',
        });
    }

    if (strategy === 'embedding_similarity') {
        if (!topic.description) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['treatment', 'topic_scope', 'description'],
                message: 'treatment.topic_scope.description is required when strategy is \'embedding_similarity\'.',
            });
        }
        // The gate names the service it embeds with, and the reference is
        // resolved HERE — at import — rather than at the first turn. The singleton
        // this replaces could only be checked for existence; a named reference into
        // a catalog can be checked for RESOLUTION.
        const embeddings = contract.embeddings;
        const serviceName = topic.embedding_service;
        if (!embeddings) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['embeddings'],
                message: 'embeddings.services[] must be declared when treatment.topic_scope.strategy is \'embedding_similarity\'.',
            });
        } else if (!serviceName) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['treatment', 'topic_scope', 'embedding_service'],
                message: 'treatment.topic_scope.embedding_service is required when strategy is \'embedding_similarity\' — name one of embeddings.services[].',
            });
        } else {
            const declared = embeddings.services.find((s) => s.name === serviceName);
            if (!declared) {
                const names = embeddings.services.map((s) => s.name).join(', ');
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['treatment', 'topic_scope', 'embedding_service'],
                    message: `treatment.topic_scope.embedding_service '${serviceName}' is not declared in embeddings.services[] (declared: ${names}).`,
                });
            } else if (declared.provider === 'local') {
                // `local` remains a deferred, unimplemented placeholder — surfaced at
                // import time so tenants get a clear message instead of a runtime
                // fallthrough. The implemented providers (gemini, openai,
                // bedrock, anthropic-via-Voyage) are accepted.
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['embeddings', 'services'],
                    message: `embedding_similarity strategy does not yet support provider 'local' (deferred), declared by embeddings.services[] '${serviceName}'. Use provider 'gemini'.`,
                });
            }
        }
    }

    if (strategy === 'llm_classifier' && !topic.description) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['treatment', 'topic_scope', 'description'],
            message: 'treatment.topic_scope.description is required when strategy is \'llm_classifier\'.',
        });
    }
}).superRefine((contract, ctx) => {
    // A schedule's slots are instants only in a zone: its own, else the root's. With neither the
    // document is refused rather than read in a zone the platform would have chosen for the tenant.
    if (contract.timezone === undefined) {
        contract.schedules?.forEach((schedule, idx) => {
            if (schedule.timezone !== undefined) return;
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['schedules', idx, 'timezone'],
                message: `schedule '${schedule.name}' declares no timezone and the contract has no \`timezone:\` root; declare one of the two`,
            });
        });
    }
}).superRefine((contract, ctx) => {
    // Cross-field validation for mcp_servers — namespace
    // uniqueness, entity non-collision, tool-name uniqueness, capability
    // reference resolution, transport-URL consistency.
    validateMcpServersContract(contract, ctx);
}).superRefine((contract, ctx) => {
    // Natural-key uniqueness for name-keyed entries.
    // Each of these is the PK on its backing DB table; duplicates would
    // silently collapse on upsert, hiding authoring mistakes.

    // 1. Unique constraint name per tenant (contract.constraints PK)
    if (contract.constraints) {
        const seen = new Map<string, number>();
        contract.constraints.forEach((c, idx) => {
            const prior = seen.get(c.name);
            if (prior !== undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['constraints', idx, 'name'],
                    message: `Duplicate constraint name '${c.name}' (also at constraints[${prior}]). Constraint names must be unique per tenant.`,
                });
            } else {
                seen.set(c.name, idx);
            }
        });

        // 1b. Every `applies_to` entry must RESOLVE to what its constraint can act on.
        //
        // `applies_to` holds names and both enforcers key on an exact match: the audit-trail
        // verifier reports an unresolvable name as *not applicable*, and the masking decorator
        // simply never matches it. So a rename that misses the constraint — or a plain typo —
        // turns both a privacy control and a `strict` compliance control OFF, in silence, while
        // the stored row still reads `enforcement: strict`. Nothing anywhere said a word.
        //
        // What a name may resolve to depends on the enforcer. The masking decorator wraps a
        // capability's handler, so it resolves a capability only. The audit-trail verifier asks what
        // a flow's steps ran, and a step runs a capability or an action, so it resolves
        // either.
        //
        // Same treatment the topic-scope embedding reference gets below: a named reference into a
        // catalog is checkable for RESOLUTION, and the place to check it is the import.
        const declaredCapabilities = new Set((contract.capabilities ?? []).map((c) => c.name));
        const declaredActions = actionNamesOf(contract);
        contract.constraints.forEach((c, idx) => {
            const runsActions = c.type === 'compliance' && c.rule === 'audit_trail';
            (c.applies_to ?? []).forEach((name, i) => {
                if (declaredCapabilities.has(name) || (runsActions && declaredActions.has(name))) return;
                const known = [...declaredCapabilities, ...(runsActions ? declaredActions : [])].join(', ') || '(none declared)';
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['constraints', idx, 'applies_to', i],
                    message: `constraint '${c.name}' applies_to '${name}', which is not declared as `
                        + `${runsActions ? 'a capability or an action' : 'a capability'} (declared: ${known}). `
                        + 'Enforcement matches names exactly, so an unresolvable name silently disables this '
                        + 'constraint at run time.',
                });
            });
        });
    }

    // 2. Unique rule name per events section (contract.events PK) + per-effect
    //    cross-field refs for `flow` effects — stated once, in `eventRuleReferenceIssues`, which
    //    also judges the contract a granular edit leaves stored.
    for (const issue of eventRuleReferenceIssues(contract)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: [...issue.path], message: issue.message });
    }

    // 3. Unique on_completion name per flow (contract."flows/on_completion" PK)
    if (contract.flows) {
        contract.flows.forEach((flow, flowIdx) => {
            if (!flow.on_completion) return;
            const seen = new Map<string, number>();
            flow.on_completion.forEach((oc, ocIdx) => {
                const prior = seen.get(oc.name);
                if (prior !== undefined) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        path: ['flows', flowIdx, 'on_completion', ocIdx, 'name'],
                        message: `Duplicate on_completion name '${oc.name}' in flow '${flow.name}' (also at on_completion[${prior}]). Names must be unique per flow.`,
                    });
                } else {
                    seen.set(oc.name, ocIdx);
                }
            });
        });
    }

});

export type SystemContract = z.output<typeof SystemContractSchema>;

/**
 * A top-level key of the contract document.
 *
 * Derived from the schema, never listed. Adding a root to `SystemContractSchema`
 * adds it here, and every total `Record<ContractRootName, …>` in the tree stops
 * compiling until its author decides what the new root means — which is how
 * `sectionForRoot` (`domain/types/authorization.ts`) and the publish gate's
 * `UPSERT_DECLARES_ROOT` both refuse to fail open on a root nobody thought about.
 */
export type ContractRootName = keyof SystemContract;

/**
 * Normalize a parsed SystemContract: every root is at the top level, so nothing is lifted or relocated, and what a transition's
 * `opens` derives — the transitions out of its waiting state and the grants that take them — is materialized.
 */
export function normalizeContract(contract: SystemContract): SystemContract {
    return deriveOperationEdges(contract);
}

// ============================================================================
// SYSTEM LAYER SPEC
// ============================================================================

const SystemFieldConstraintSchema = z.object({
    field: SlugSchema,
    rule: z.string(),
    message: z.string().optional(),
});

export const SystemEntitySchema = z.object({
    name: SlugSchema,
    invariants: z.array(z.string()).optional().default([]),
    constraints: z.array(SystemFieldConstraintSchema).optional().default([]),
});

export const SystemSpecSchema = z.object({
    entities: z.array(SystemEntitySchema),
});

export type SystemSpec = z.infer<typeof SystemSpecSchema>;

export interface MergedContract {
    contract: SystemContract;
    systemSpec: SystemSpec | null;
}
