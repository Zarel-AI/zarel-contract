// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';

import type { EntityAction } from '../schemas/intent.js';
import { KebabSlugSchema } from '../schemas/intent-foundation.js';
import { TransitionEndpointsSchema } from './transition-ref-schema.js';

// Zod schemas for the SEMANTIC plane of a contract.
// These live in `<name>.i18n.<locale>.yaml` sibling files; the importer merges
// them into the per-row `i18n` JSONB column. Every layer is `.strict()` so
// unknown keys at any depth abort parse (mirroring the structural side).

const LabelOnlyBlock = z.object({
    label: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
}).strict();

// At least one of {label, description} should be present, but
// either is sufficient. We don't enforce the "at least one" rule at the
// schema level — empty blocks are allowed and treated as no-op so the
// splitter doesn't have to guard every resource type before emitting.
const RequiredLabelBlock = z.object({
    label: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
}).strict();

// entities.<name>.fields.<field>.transitions.<from->to>
// Label is optional — clients fall back to a stringified from→to.
const SemanticTransitionBlock = z.object({
    label: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
}).strict();

// entities.<name>.fields.<field>
// Label is optional — a field block may carry only values/states
// (enum dictionaries) without a top-level label.
export const SemanticFieldSchema = z.object({
    label: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    values: z.record(z.string(), z.string().min(1)).optional(),
    states: z.record(z.string(), z.string().min(1)).optional(),
    transitions: z.record(
        // The ONE reading of a transition key, `<from>-><to>` (`TransitionEndpointsSchema`), the one every reader takes: each half
        // is a state name, held to the slug rule a state is declared under.
        z.string().refine((key) => TransitionEndpointsSchema.safeParse(key).success, 'transition key must be <from>-><to>: two state names, each a slug, joined by "->"'),
        SemanticTransitionBlock,
    ).optional(),
}).strict().superRefine((block, ctx) => {
    // `values:` and `states:` both land on one `enum_value` row per slot (`field.slot`), so a slot named
    // in both is ONE element declared twice: refused here, naming both declarations, never left for the
    // write to meet as a duplicate key.
    for (const slot of Object.keys(block.states ?? {})) {
        if (block.values !== undefined && Object.hasOwn(block.values, slot)) {
            ctx.addIssue({
                code: 'custom',
                path: ['states', slot],
                message: `'${slot}' is declared under both values.${slot} and states.${slot}; they are one label of the field, so declare it once`,
            });
        }
    }
});

// entities.<name>
// Label is optional — a resource block may carry only description,
// values, or fields. Clients fall back to the entity name when label is absent.
/**
 * entities.<name>.aliases: what a person in this locale may call the entity besides its label
 * ("tenencia", "mis acciones" for `holdings` in Spanish). The model is told the aliases of the
 * reader's locale and of the canonical one; the `auto_derived` topic gate matches every locale's.
 * Human language lives here, never in the structural YAML, which holds no term of any language.
 */
export const EntityAliasesSchema = z.array(z.string().trim().min(1).max(100)).min(1).max(20)
    .refine((aliases) => new Set(aliases.map((a) => a.toLowerCase())).size === aliases.length, 'aliases must be unique, ignoring case');

/**
 * entities.<name>.operations.<verb>: what a generic record verb of the entity is for, in this locale (§9d: a key is a word of
 * the language — the verbs — or a reference). Its `description` is the sentence the verb's MCP tool and the conversation prompt's
 * operation line carry; copy only the model reads.
 */
const OperationBlock = z.object({ description: z.string().min(1) }).strict().optional();
export const SemanticOperationsSchema = z.object({
    create: OperationBlock,
    read: OperationBlock,
    list: OperationBlock,
    update: OperationBlock,
    delete: OperationBlock,
    availability: OperationBlock,
}).strict() satisfies z.ZodType<{ readonly [V in EntityAction]?: { readonly description: string } }>;

export const SemanticEntitySchema = z.object({
    label: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    aliases: EntityAliasesSchema.optional(),
    operations: SemanticOperationsSchema.optional(),
    fields: z.record(z.string(), SemanticFieldSchema).optional(),
    // entities.<name>.checks.<check>: a write guard's own
    // semantics. Its `description` IS the prompt shown when a `confirm` guard
    // pauses a write — the same server-resolved chain as `action.description`,
    // which is why the guard needs an identity in the semantics table rather than
    // a second free-text key on the check itself.
    checks: z.record(z.string(), LabelOnlyBlock).optional(),
}).strict();

// flows.<name>
// Label is optional — a flow's structural definition may only
// supply a description (no label), in which case clients fall back to the
// flow `name` as the display title.
const SemanticFlowSchema = z.object({
    label: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    steps: z.record(z.string(), LabelOnlyBlock).optional(),
    // `control_message` is the completion's reply — a deterministic template the user
    // receives verbatim, resolved requested → canonical like a topic refusal's.
    on_completion: z.record(z.string(), z.object({
        label: z.string().min(1).optional(),
        description: z.string().min(1).optional(),
        control_message: z.string().min(1).optional(),
    }).strict()).optional(),
    // flows.<flow>.on_error.<step> — a `respond_to_user` step's reply when the step fails,
    // resolved requested → canonical like an on_completion reply. It carries nothing else.
    on_error: z.record(z.string(), z.object({
        control_message: z.string().min(1),
    }).strict()).optional(),
}).strict();

// channels.<channel>.templates.<id>.<version> — a channel template's body in this locale: the text the runtime
// renders when it resolves the recipient's locale to this one. The canonical locale's body is the template's own `body`
// in the structural contract; a body here names exactly the variables that template declares. Nothing else is localized.
const SemanticChannelTemplateBody = z.object({
    body: z.string().min(1),
}).strict();
const SemanticChannelSchema = z.object({
    templates: z.record(KebabSlugSchema, z.record(z.string().regex(/^[1-9][0-9]*$/, 'a template version is a positive integer'), SemanticChannelTemplateBody)).optional(),
}).strict();

// mcp_servers.<namespace>
const SemanticMcpServerSchema = z.object({
    label: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    allowed_tools: z.record(z.string(), z.object({
        description: z.string().min(1).optional(),
        // mcp_servers.<namespace>.allowed_tools.<tool>.inputs.<input> — an argument's description.
        inputs: z.record(z.string(), z.object({
            description: z.string().min(1).optional(),
        }).strict()).optional(),
        // mcp_servers.<namespace>.allowed_tools.<tool>.outputs.<output> — a returned member's description.
        outputs: z.record(z.string(), z.object({
            description: z.string().min(1).optional(),
        }).strict()).optional(),
    }).strict()).optional(),
}).strict();

// topic_refusals.<category> (and the reserved `_hard_fallback`).
// Carries the classifier `description` plus the deterministic `control_message`.
const SemanticTopicRefusalBlock = z.object({
    label: z.string().min(1).optional(),
    description: z.string().min(1).optional(),
    control_message: z.string().min(1).optional(),
}).strict();

// authorization tree — every leaf is `{ description? }`.
const SemanticAuthorizationLeaf = z.object({
    description: z.string().min(1).optional(),
}).strict();

const SemanticAuthorizationPolicies = z.record(z.string(), SemanticAuthorizationLeaf);

const SemanticAuthorizationContractSection = z.object({
    policies: SemanticAuthorizationPolicies.optional(),
}).strict();

const SemanticAuthorizationLlmServiceActions = z.record(z.string(), SemanticAuthorizationLeaf);

const SemanticAuthorizationLlmServiceRole = z.record(z.string(), SemanticAuthorizationLlmServiceActions);

const SemanticAuthorizationSchema = z.object({
    spec: z.record(z.string(), SemanticAuthorizationContractSection).optional(),
    runtime: z.object({
        entities: z.record(z.string(), z.object({
            policies: SemanticAuthorizationPolicies.optional(),
        }).strict()).optional(),
        flows: z.record(z.string(), z.object({
            policies: SemanticAuthorizationPolicies.optional(),
        }).strict()).optional(),
        llm_services: z.record(z.string(), z.object({
            policies: SemanticAuthorizationLlmServiceRole.optional(),
        }).strict()).optional(),
    }).strict().optional(),
}).strict();

// Top-level semantic file.
export const ContractSemanticSchema = z.object({
    entities: z.record(z.string(), SemanticEntitySchema).optional(),
    roles: z.record(z.string(), RequiredLabelBlock).optional(),
    actions: z.record(z.string(), RequiredLabelBlock).optional(),
    capabilities: z.record(z.string(), LabelOnlyBlock).optional(),
    flows: z.record(z.string(), SemanticFlowSchema).optional(),
    channels: z.record(KebabSlugSchema, SemanticChannelSchema).optional(),
    schemas: z.record(z.string(), z.object({
        description: z.string().min(1).optional(),
    }).strict()).optional(),
    constraints: z.record(z.string(), z.object({
        description: z.string().min(1).optional(),
    }).strict()).optional(),
    events: z.record(z.string(), LabelOnlyBlock).optional(),
    mcp_servers: z.record(z.string(), SemanticMcpServerSchema).optional(),
    llm_services: z.record(z.string(), LabelOnlyBlock).optional(),
    schedules: z.record(z.string(), LabelOnlyBlock).optional(),
    // The name each identity upstream's sign-in button shows ("Continuar con …"). Required in the block, and a
    // publish refuses a declared upstream with no canonical label, so the button always has words.
    identity: z.object({
        upstreams: z.record(z.string(), z.object({
            label: z.string().trim().min(1).max(64),
        }).strict()).optional(),
    }).strict().optional(),
    // Hard-refusal semantic content; keys are category slugs plus
    // the reserved `_hard_fallback` sentinel (leading underscore allowed here;
    // persisted under element_name `hard_fallback`).
    topic_refusals: z.record(z.string(), SemanticTopicRefusalBlock).optional(),
    authorization: SemanticAuthorizationSchema.optional(),
    metadata: z.object({
        label: z.string().min(1).optional(),
        description: z.string().min(1).optional(),
    }).strict().optional(),
}).strict();

export type SemanticLabelBlock = z.infer<typeof RequiredLabelBlock>;
export type SemanticOptionalBlock = z.infer<typeof LabelOnlyBlock>;
export type SemanticFieldBlock = z.infer<typeof SemanticFieldSchema>;
export type ContractSemantic = z.infer<typeof ContractSemanticSchema>;

export type SemanticEntityBlock = z.infer<typeof SemanticEntitySchema>;
