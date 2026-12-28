// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';
// The ONE state-transition schema (leaf module, no cycle) — see the note on
// `ManagementPayloadSchema.transition`.
import { StateTransitionSchema } from '../parser/transition-schemas.js';
import { SortSpecSchema } from '../domain/types/record.js';
import {
    BaseIntentSchema,
    PaginationSchema,
    QueryFilterSchema,
} from './intent-foundation.js';
export { ActorTypeSchema, ChannelNameSchema, IntentStatusSchema, ActorContextSchema, IntentSourceSchema, QueryOperatorSchema, QueryFilterSchema, PaginationSchema, BaseIntentSchema, ValidationErrorSchema, ValidationResultSchema, createTimestamp, DEFAULT_CONFIDENCE_THRESHOLD } from './intent-foundation.js';
export type { ChannelName, IntentStatus, ActorContext, ValidationError, ValidationResult } from './intent-foundation.js';

// =============================================================================
// Entity Intent Types
// =============================================================================

/** The verbs a declared action's `type` may take: the operations a contract may give a name of its own. */
export const ACTION_VERBS = ['create', 'read', 'update', 'delete', 'list'] as const;
export type ActionVerb = typeof ACTION_VERBS[number];

/**
 * Every verb a bare `<entity>.<verb>` intent carries, each with one record tool. `availability` reads the
 * free times of an entity whose exclusion declares `within`; no action gives it a name, because it reads no record.
 */
export const ENTITY_ACTIONS = [...ACTION_VERBS, 'availability'] as const;
export type EntityAction = typeof ENTITY_ACTIONS[number];

/**
 * The actions that act on ONE record, so an intent of either names it: its payload carries the target
 * `id`. One rule for every entity; the entity handler refuses an intent without it before any
 * tool call. A guessed `id` is the floor's to refuse, as it always was.
 */
export const ENTITY_ACTIONS_NAMING_A_TARGET = ['update', 'delete'] as const satisfies ReadonlyArray<EntityAction>;

/** The rule name of the refusal an update or delete carries when its payload names no target. */
export const TARGET_NOT_NAMED_RULE = 'target_not_named';

/** What the reply states when an update or delete names no target: no record of the caller's was matched. */
export const TARGET_NOT_NAMED_WORDS = 'No record of yours matches.';

// Reserved prefixes that are intent namespaces, not tenant entity or action names.
// Shared single source of truth used by Zod schemas, the runtime intent dispatcher, and
// the action-surface validators. The set covers every top-level prefix
// the dispatcher routes today plus their plurals (which are obvious confusables for
// the LLM): entity/entities (entity-management), conversation (dialog), state_machine
// (HITL transitions), external (closes a latent gap), workflow,
// query/system (intent-foundation), action/actions, skill/skills (future).
export const RESERVED_INTENT_NAMESPACES = [
    'entity', 'entities',
    'conversation',
    'state_machine',
    'external',
    'workflow',
    'query', 'system',
    'action', 'actions',
    'skill', 'skills',
    'role', 'roles',
    // Contract-management namespaces. No ManagementIntentType uses a bare
    // `contract.`/`management.` prefix (management types live under `entity.`/
    // `role.`), but reserving them here keeps a stray/injected `contract.read`
    // or `management.create` from parsing as runtime record CRUD on a tenant
    // entity that happened to be named `contract`/`management` — it resolves to
    // an unsupported intent instead (fail-closed). The scope backstop classifies
    // management intents by exact ManagementIntentTypeSchema membership, so this
    // reservation is the layer that guards these management-shaped namespaces.
    'contract', 'management',
    // The `policy.*` authorization-policy intent namespace. Reserving it
    // keeps a tenant from naming an entity/action `policy` (which would collide
    // with the policy.* intents) and guards a stray `policy.read` from resolving
    // as record CRUD on such an entity — fail-closed, same rationale as above.
    'policy',
] as const;
const _reservedSet = new Set<string>(RESERVED_INTENT_NAMESPACES);

// Entity intent types use the format {entity_name}.{action} (e.g. "orders.read", "menu_items.create")
export const EntityIntentTypeSchema = z.string().regex(
    /^[a-z][a-z0-9_]*\.(create|read|update|delete|list)$/,
    'Entity intent type must match {entity_name}.{action}',
).refine(
    s => !_reservedSet.has(s.slice(0, s.lastIndexOf('.'))),
    `Entity name must not be a reserved intent namespace (${RESERVED_INTENT_NAMESPACES.join(', ')})`,
);

// Action intent types use the format action.<name>. Single segment after
// the prefix; <name> is a slug matching action declarations in the active tenant.
export const ActionIntentTypeSchema = z.string().regex(
    /^action\.[a-z][a-z0-9_]*$/,
    'Action intent type must match action.<name>',
);

/**
 * The keys an entity intent's payload may carry. Each action honours its own subset of them
 * and refuses the rest (the handler's `HONOURED_PAYLOAD_KEYS`); a key outside this vocabulary is a
 * field value on a create or update, and refused on any other action. A list is ordered by `sort`,
 * the list door's own shape (`SortSpecSchema`, `[{ field, dir }]`), so the model, the MCP list tool
 * and a REST caller order in one vocabulary; the intent's former `order_by` / `direction` was
 * accepted and never forwarded, and is gone.
 */
export const EntityPayloadSchema = z.object({
    entity_name: z.string().min(1).optional(),
    id: z.number().int().optional(),
    ids: z.array(z.number().int()).optional(),
    data: z.record(z.string(), z.unknown()).optional(),
    filters: z.array(QueryFilterSchema).optional(),
    pagination: PaginationSchema.optional(),
    sort: z.array(SortSpecSchema).optional(),
});

/** Every key {@link EntityPayloadSchema} declares: the payload vocabulary, of which each action honours a subset. */
export const ENTITY_PAYLOAD_KEYS = Object.keys(EntityPayloadSchema.shape) as ReadonlyArray<keyof EntityPayload>;
export type EntityPayload = z.infer<typeof EntityPayloadSchema>;

export const EntityIntentSchema = BaseIntentSchema.extend({
    intent_type: EntityIntentTypeSchema,
    payload: EntityPayloadSchema,
});
export type EntityIntent = z.infer<typeof EntityIntentSchema>;

// Action intents reuse the entity payload shape. The action-intent
// handler synthesises an EntityIntent from the resolved (entity, type) at dispatch
// time and forwards the same payload unchanged.
export const ActionIntentSchema = BaseIntentSchema.extend({
    intent_type: ActionIntentTypeSchema,
    payload: EntityPayloadSchema,
});
export type ActionIntent = z.infer<typeof ActionIntentSchema>;

// =============================================================================
// Management Intent Types
// =============================================================================

export const ManagementIntentTypeSchema = z.enum([
    'entity.list',
    'entity.get',
    'entity.create',
    'entity.update',
    'entity.delete',
    'entity.export',
    'entity.add_field',
    'entity.update_field',
    // Field state-machine transitions (kept in the already-reserved
    // `entity.` namespace — same authz section `entities`; NOT `state_machine.` which
    // is runtime HITL) + tenant role definitions (`role.` namespace, reserved above).
    'entity.add_transition',
    'entity.update_transition',
    'entity.delete_transition',
    // Entity checks — a guard expression or a window limit (`entities[].checks[]`), identified within
    // the entity by its `name`. Same `entity.` namespace and `entities` section as the transitions.
    'entity.add_check',
    'entity.update_check',
    'entity.delete_check',
    'role.create',
    'role.update',
    // Authorization policy definitions — a uniform (target, role, action)
    // family under the reserved `policy.` namespace. Set/upsert only (removal is out of scope).
    // `policy.set_contract` is the only ceiling-relevant op.
    'policy.set_contract',
    'policy.set_runtime_entity',
    'policy.set_runtime_flow',
    'policy.set_runtime_llm_service',
    'policy.set_contract_llm_service',
]);
export type ManagementIntentType = z.infer<typeof ManagementIntentTypeSchema>;

export const ManagementPayloadSchema = z.object({
    entity_name: z.string().optional(),
    field_name: z.string().optional(),
    label: z.string().optional(),
    description: z.string().optional(),
    field_definition: z.record(z.string(), z.unknown()).optional(),
    // Transition + role payloads. A staged transition is
    // validated by the SAME schema the apply-time parser uses — not a mirror of
    // it. The mirror this replaced silently dropped `effect` / `confirm_roles`
    // and still named the rule key `description`, so an operator editing a
    // transition through the assistant staged a transition whose guard was gone.
    // Sharing the value is what makes that class of drift unrepresentable; it
    // also moves the `__`-encoding and confirm-transition invariants from apply time
    // to intent time, which is the reason a staged-transition schema exists.
    transition: StateTransitionSchema.optional(),
    // An entity check, as the contract declares it. A bag here and validated at staging by the
    // parser's own `CheckSchema` (`entity-schemas.ts`), which this module cannot import without a
    // cycle — `entity-schemas.ts` imports this one. A second, hand-kept check schema here would be
    // the mirror the `transition` note above records drifting. `entity.add_check` carries `checks`,
    // one or more, staged together or not at all: a turn compiles ONE intent, so a rule with two
    // bounds ("10 a day and 500,000 a day") staged one check per intent lost its second bound.
    // `entity.update_check` carries the whole `check` it replaces; `entity.delete_check` reads only
    // its `name`.
    checks: z.array(z.record(z.string(), z.unknown())).optional(),
    check: z.record(z.string(), z.unknown()).optional(),
    role_name: z.string().optional(),
    auto_assign: z.boolean().optional(),
    // Authorization-policy payloads — the uniform (target, role, action)
    // family. `section` targets a contract section (policy.set_contract); `name`
    // targets an entity/flow/service (the runtime + llm_service ops); `fields` is
    // the optional field-level scope for entity policies. The per-surface `action`
    // vocabulary is validated fail-closed by the staging mutators (the payload
    // schema is shared, so it carries `action` as a free string here).
    section: z.string().optional(),
    name: z.string().optional(),
    role: z.string().optional(),
    action: z.string().optional(),
    fields: z.array(z.string()).optional(),
});
export type ManagementPayload = z.infer<typeof ManagementPayloadSchema>;

export const ManagementIntentSchema = BaseIntentSchema.extend({
    intent_type: ManagementIntentTypeSchema,
    payload: ManagementPayloadSchema,
});
export type ManagementIntent = z.infer<typeof ManagementIntentSchema>;

// =============================================================================
// Query Intent Types (Complex Queries)
// =============================================================================

export const QueryIntentTypeSchema = z.enum([
    'query.aggregate',
    'query.join',
    'query.report',
]);

export const AggregationSchema = z.object({
    field: z.string(),
    function: z.enum(['count', 'sum', 'avg', 'min', 'max']),
    alias: z.string().optional(),
});

export const QueryPayloadSchema = z.object({
    query_type: z.string(),
    entities: z.array(z.string()),
    aggregations: z.array(AggregationSchema).optional(),
    filters: z.array(QueryFilterSchema).optional(),
    group_by: z.array(z.string()).optional(),
    having: z.array(QueryFilterSchema).optional(),
    sort: z.array(SortSpecSchema).optional(),
    pagination: PaginationSchema.optional(),
});

export const QueryIntentSchema = BaseIntentSchema.extend({
    intent_type: QueryIntentTypeSchema,
    payload: QueryPayloadSchema,
});
export type QueryIntent = z.infer<typeof QueryIntentSchema>;

// =============================================================================
// State Machine Intent Types
// =============================================================================

export const StateMachineIntentTypeSchema = z.enum([
    'state_machine.list_pending_approval_requests',
]);

// NO DECISION INTENT. The model lists the approvals pending for its actor; it never decides one. An
// approval request is decided only by a person acting directly on an authenticated surface
// (`regulatory.md` §3), so no intent the model proposes can carry a decision.
export const StateMachinePayloadSchema = z.object({
    input_data: z.record(z.string(), z.unknown()).optional(),
});

export const StateMachineIntentSchema = BaseIntentSchema.extend({
    intent_type: StateMachineIntentTypeSchema,
    payload: StateMachinePayloadSchema,
});
export type StateMachineIntent = z.infer<typeof StateMachineIntentSchema>;


// =============================================================================
// Conversation Intent Types (Dialog Management)
// =============================================================================

export const ConversationIntentTypeSchema = z.enum([
    'conversation.clarify',
    'conversation.confirm',
    'conversation.cancel',
    'conversation.help',
    'conversation.reset',
    'conversation.out_of_scope',
]);

export const ConversationPayloadSchema = z.object({
    clarification_needed: z.array(z.string()).optional(),
    options: z.array(z.string()).optional(),
    message: z.string().optional(),
    pending_intent: BaseIntentSchema.partial().optional(),
    suggested_actions: z.array(z.string()).optional(),
});

export const ConversationIntentSchema = BaseIntentSchema.extend({
    intent_type: ConversationIntentTypeSchema,
    payload: ConversationPayloadSchema,
});
export type ConversationIntent = z.infer<typeof ConversationIntentSchema>;

// =============================================================================
// System Intent Types
// =============================================================================

export const SystemIntentTypeSchema = z.enum([
    'system.health_check',
    'system.scheduled_task',
    'system.webhook',
    'system.notification',
]);

export const SystemPayloadSchema = z.object({
    event_type: z.string(),
    event_data: z.record(z.string(), z.unknown()),
    retry_count: z.number().int().nonnegative().optional(),
    source_url: z.url().optional(),
});

export const SystemIntentSchema = BaseIntentSchema.extend({
    intent_type: SystemIntentTypeSchema,
    payload: SystemPayloadSchema,
});
export type SystemIntent = z.infer<typeof SystemIntentSchema>;

// =============================================================================
// Workflow Trigger Intent Types
// =============================================================================

export const WorkflowTriggerIntentTypeSchema = z.literal('workflow.trigger');

// `confidence` is NOT here: it belongs to the Intent envelope (`BaseIntentSchema`),
// which is where `LLMCompilationResponseSchema` validates it and where the compiler
// puts it. Declaring it on the payload too described a field nothing ever produced,
// while `inputs` — which production does produce (conversational param-passing) —
// was missing.
export const WorkflowTriggerPayloadSchema = z.object({
    flow_name: z.string().min(1),
    inputs: z.record(z.string(), z.unknown()).optional(),
});

export const WorkflowTriggerIntentSchema = BaseIntentSchema.extend({
    intent_type: WorkflowTriggerIntentTypeSchema,
    payload: WorkflowTriggerPayloadSchema,
});
export type WorkflowTriggerIntent = z.infer<typeof WorkflowTriggerIntentSchema>;

export type Intent =
    | EntityIntent
    | ActionIntent
    | ManagementIntent
    | QueryIntent
    | StateMachineIntent
    | ConversationIntent
    | SystemIntent
    | WorkflowTriggerIntent;
