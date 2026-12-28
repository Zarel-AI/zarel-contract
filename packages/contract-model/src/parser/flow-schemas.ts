// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Flow Execution Model Zod Schemas
 *
 * Defines validation schemas for the 4 new contract sections:
 *   - schemas (transient type definitions)
 *   - capabilities (typed execution units)
 *   - flows (DAG-based flow definitions)
 *   - constraints (cross-cutting rules)
 */

import { z } from 'zod';
import { ConstraintTypeSchema, ConstraintRuleSchema, refineConstraintPair } from '../domain/types/flow.js';
import { modelDirected } from '../schemas/text-kind.js';
import { uniqueNames } from '../schemas/unique-names.js';
import { EnforcementSchema } from './actions-and-process-model-schemas.js';
import { EntityNameSchema, FieldNameSchema, SlugSchema } from './common.js';
import { ValueDeclarationSchema } from './entity-schemas.js';

// ============================================================================
// TRANSIENT SCHEMA DEFINITIONS (§ schemas section)
// ============================================================================

// A schema is a list of fields (`fields`, each an object declaring the field in the field vocabulary) and, beside it,
// the NAMES it takes (`take`) from the entity `from` names, each with that field's own declaration, `required` included. The old
// JSON-Schema-shaped tree and its own type set are gone: one definition of a type serves entities, schemas and
// trigger inputs.
const SCHEMA_DEFINITION_SHAPE = {
    description: modelDirected(z.string().optional()),
    from: EntityNameSchema.optional(),
    take: z.array(FieldNameSchema).default([]),
    fields: z.array(ValueDeclarationSchema).default([]),
};

function refineSchemaDefinition(
    schema: { readonly from?: string | undefined; readonly take: ReadonlyArray<string>; readonly fields: ReadonlyArray<{ readonly name: string }> },
    ctx: z.RefinementCtx,
): void {
    const seen = new Set<string>();
    const each = (key: 'take' | 'fields', names: ReadonlyArray<string>): void => names.forEach((name, index) => {
        if (seen.has(name)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `field '${name}' is declared twice within a schema`, path: [key, index] });
        }
        seen.add(name);
    });
    each('take', schema.take);
    each('fields', schema.fields.map((f) => f.name));
    if (seen.size === 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'a schema declares at least one field: in `fields`, or by name in `take`', path: ['fields'] });
    }
    if (schema.from === undefined && schema.take.length > 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: '`take` names fields of an entity: declare "from"', path: ['take'] });
    }
}

/** A schema's definition, as the row of `contract.schemas` stores it: the fields, never the name. */
export const TransientSchemaDefinitionSchema = z.object(SCHEMA_DEFINITION_SHAPE).strict().superRefine(refineSchemaDefinition);

/**
 * A schema as a contract declares it: an item of the top-level `schemas:` list, its `name` beside
 * its definition. The name is the column `contract.schemas.name` — `VARCHAR(64)` carrying
 * `CHECK (name ~ SLUG_PATTERN)` — so a slug judges it here, where it was once the key of a map no
 * parser judged (a schema named `Order Payload` reached the column and raised 23514).
 */
export const SchemaDeclarationSchema = z.object({
    name: SlugSchema,
    ...SCHEMA_DEFINITION_SHAPE,
}).strict().superRefine(refineSchemaDefinition);

// ============================================================================
// CAPABILITY DEFINITIONS (§ capabilities section)
// ============================================================================

// --- Type-specific config schemas ---

// Each member is `.strict()`: a key a kind does not declare is refused, never stripped. A step
// that runs an action of the tenant's names it as `action:` itself; no capability wraps one.

const LLMCapabilityConfigSchema = z.object({
    type: z.literal('llm'),
    name: SlugSchema,
    description: modelDirected(z.string().optional()),
    config: z.object({
        prompt_template: modelDirected(z.string().min(1)),
        output_schema: z.string().optional(),
        on_low_confidence: z.object({
            threshold: z.number().min(0).max(1),
            fallback: z.string(),
        }).optional(),
    }).strict(),
}).strict();

const ValidationCapabilityConfigSchema = z.object({
    type: z.literal('validation'),
    name: SlugSchema,
    description: modelDirected(z.string().optional()),
    config: z.object({
        schema_ref: z.string().min(1),
        on_failure: z.enum(['abort_flow', 'continue']).optional(),
    }),
}).strict();

const RuleEngineCapabilityConfigSchema = z.object({
    type: z.literal('rule_engine'),
    name: SlugSchema,
    description: modelDirected(z.string().optional()),
    config: z.object({
        rules: z.array(z.object({
            condition: z.string().min(1),
            output: z.record(z.string(), z.unknown()),
        })).min(1),
        default: z.record(z.string(), z.unknown()).optional(),
        output_schema: z.string().optional(),
    }),
}).strict();

const ObservabilityCapabilityConfigSchema = z.object({
    type: z.literal('observability'),
    name: SlugSchema,
    description: modelDirected(z.string().optional()),
    config: z.object({
        captures: z.array(z.string()).min(1),
        format: z.string().optional(),
        target: z.string().optional(),
    }),
}).strict();

const EventRequestCapabilityConfigSchema = z.object({
    type: z.literal('event_request'),
    name: SlugSchema,
    description: modelDirected(z.string().optional()),
    config: z.object({
        event_name: z.string().min(1),
        timeout_seconds: z.number().int().min(1).optional(),
        output_schema: z.string().optional(),
    }),
}).strict();

/**
 * A headless step's call of one external MCP tool: `tool` is `<namespace>.<tool>` of an
 * `mcp_servers[].allowed_tools` entry, and `on_unknown` the step of the flow the run continues at
 * when the call may have left and its outcome is not known. Nothing defaults `on_unknown`: an author
 * who does not name the reaction has not decided one, so publish refuses its absence
 * (`validateExternalToolCapabilities`) and the run has no built-in pause.
 */
const ExternalToolCapabilityConfigSchema = z.object({
    type: z.literal('external_tool'),
    name: SlugSchema,
    description: modelDirected(z.string().optional()),
    config: z.object({
        tool: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/, 'must be `<namespace>.<tool>`'),
        on_unknown: SlugSchema,
    }).strict(),
}).strict();

export const FlowCapabilityDefinitionSchema = z.discriminatedUnion('type', [
    LLMCapabilityConfigSchema,
    ValidationCapabilityConfigSchema,
    RuleEngineCapabilityConfigSchema,
    ObservabilityCapabilityConfigSchema,
    EventRequestCapabilityConfigSchema,
    ExternalToolCapabilityConfigSchema,
]);

// ============================================================================
// FLOW POLICIES
// ============================================================================

export const FlowPolicyActionSchema = z.enum(['trigger', 'resume', 'inspect']);

// ============================================================================
// FLOW DEFINITIONS (§ flows section)
// ============================================================================

// A flow declares exactly one honest start mode:
//   • `conversational` — surfaced to the assistant; requires an `intent`.
//   • `headless`       — started by an ECA rule / system.event flow effect;
//                        carries NO conversational fields.
// The former runtime-identical `event`/`manual` values collapsed into `headless`, and the
// dead `entry_instruction` field (zero runtime consumers) was removed. `.strict()` rejects it.
// A conversational flow may declare `inputs` — named params the assistant extracts from the
// user message into workflow.trigger.payload, seeded so steps resolve `{{trigger.payload.<name>}}`.
// Only valid on conversational triggers.
export const FlowTriggerInputSchema = ValueDeclarationSchema;

export const FlowTriggerSchema = z.object({
    type: z.enum(['conversational', 'headless']),
    intent: z.string().optional(),
    confidence_threshold: z.number().min(0).max(1).optional(),
    inputs: uniqueNames(z.array(FlowTriggerInputSchema), 'trigger input', 'within a flow trigger').optional(),
}).strict().refine(
    (t) => t.type !== 'conversational' || (t.intent !== undefined && t.intent.length > 0),
    { message: 'Conversational triggers must define an "intent" description' },
).refine(
    (t) => t.type !== 'headless' || (t.intent === undefined && t.confidence_threshold === undefined && t.inputs === undefined),
    { message: 'Headless triggers must not declare conversational-only fields (intent/confidence_threshold/inputs)' },
);

// A `respond_to_user` step's reply is semantic content, so it lives in the i18n sidecar as
// `flows.<flow>.on_error.<step>.control_message`. `instruction` is REFUSED by name, as on
// `FlowCompletionSchema`: this non-strict object would otherwise strip it, and a contract written
// before the move would publish clean with its error reply silently dropped.
export const FlowStepErrorSchema = z.object({
    action: z.enum(['abort_flow', 'fallback', 'respond_to_user']),
    instruction: z.never({
        error: 'on_error `instruction` is no longer structural: author the reply of a `respond_to_user` step as '
            + '`flows.<flow>.on_error.<step>.control_message` in the contract\'s i18n sidecars',
    }).optional(),
    fallback: z.unknown().optional(),
});

// A step runs ONE thing: a capability (`capability:`), or an action of the tenant's (`action:`).
// A reference to an action is judged as the action's own name is (`ActionDefinitionSchema`): a slug.
export const FlowStepSchema = z.object({
    name: SlugSchema,
    capability: z.string().min(1).optional(),
    action: SlugSchema.optional(),
    depends_on: z.array(z.string()).optional(),
    condition: z.string().optional(),
    // Values may be `{{template}}` strings OR structured literals (nested
    // objects/arrays/booleans, e.g. a `filters` map for a read step). The
    // template resolver (`resolveTemplates`) walks structures and only
    // interpolates string leaves, so non-string values pass through unchanged.
    input: z.record(z.string(), z.unknown()),
    output_key: z.string().optional(),
    // Absent is `{ action: abort_flow }`, which is writable: the step's failure ends the flow.
    on_error: FlowStepErrorSchema.default({ action: 'abort_flow' }),
}).refine(step => (step.capability === undefined) !== (step.action === undefined), {
    message: 'a step names exactly one of `capability:` and `action:`',
});

// `name` is the PK identifier on contract."flows/on_completion".
// `position` retained as ordering hint (optional) but not part of the natural key.
//
// The reply text is semantic content, so it lives in the i18n sidecar as
// `flows.<flow>.on_completion.<name>.control_message`. `instruction` is REFUSED by name rather
// than left to this non-strict object, which would strip it: a contract written before the move
// would otherwise publish clean and answer every completion with no text.
export const FlowCompletionSchema = z.object({
    name: SlugSchema,
    position: z.number().int().min(0).optional(),
    condition: z.string().optional(),
    instruction: z.never({
        error: 'on_completion `instruction` is no longer structural: author the reply as '
            + '`flows.<flow>.on_completion.<name>.control_message` in the contract\'s i18n sidecars',
    }).optional(),
    context_data: z.record(z.string(), z.string()).optional(),
});

// `description` removed — semantic content lives in sibling
// `*.i18n.<locale>.yaml` under `flows.<name>.description`.
export const FlowDefinitionSchema = z.object({
    name: SlugSchema,
    trigger: FlowTriggerSchema,
    steps: z.array(FlowStepSchema).min(1),
    on_completion: z.array(FlowCompletionSchema).optional(),
}).strict();

// ============================================================================
// CONSTRAINTS (§ constraints section)
// ============================================================================

// `name` is the PK identifier on contract.constraints.
// The vocabulary is CLOSED and validated as a PAIR — `type` and `rule` are not independent
// alphabets. Every enforcer guards on the pair, so a valid type carrying the wrong rule matches
// nothing and would be accepted and silently ignored. Both sets, and the pair rule, come from
// the single declaration in `domain/types/flow.ts`; nothing is copied here.
export const FlowConstraintSchema = z.object({
    name: SlugSchema,
    type: ConstraintTypeSchema,
    rule: ConstraintRuleSchema,
    // `EnforcementSchema`, not a fourth copy of the vocabulary. `ENFORCEMENT_MODES` was
    // introduced so the admin route's runtime check and the parser could not become two lists;
    // this field is written by that same route, and kept its own literal — which is the drift the
    // export was made to close, one file over.
    enforcement: EnforcementSchema.optional().default('strict'),
    // Absent is `[]`: the constraint names nothing to apply to.
    applies_to: z.array(z.string()).default([]),
    details: z.record(z.string(), z.unknown()).optional(),
}).superRefine(refineConstraintPair);
