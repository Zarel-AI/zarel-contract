// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Flow Execution Model domain types
 *
 * TypeScript interfaces for the 4 new contract sections:
 * schemas, capabilities, flows, constraints.
 */

import type { ConfirmationChallenge, ConfirmationToken } from '../confirmation.js';
import type { FieldTypeName } from '../../field-types/vocabulary.js';
import type { LocalizedContent } from './localized-content.js';
import type { ApprovalWriteVerb } from './approval-request.js';

// ============================================================================
// TRANSIENT SCHEMA DEFINITIONS
// ============================================================================

/**
 * A value declared in the field vocabulary: the one definition of a type, its options, references
 * and constraints that an entity's field also uses. A flow schema's field and a trigger input are both one.
 */
export interface ValueDeclaration {
    readonly name: string;
    readonly type: FieldTypeName;
    readonly description?: string;
    readonly required: boolean;
    readonly options?: readonly string[];
    readonly references?: string;
    readonly display_field?: string;
    readonly constraints?: Readonly<Record<string, unknown>>;
    readonly config?: Readonly<Record<string, unknown>>;
}

/**
 * A flow schema: the fields a capability's input or output must satisfy. A field is declared in full (`fields`, each
 * always an object), or named in `take` to take the declaration of the same-named field of the entity `from` names.
 */
export interface TransientSchemaDefinition {
    readonly description?: string;
    readonly from?: string;
    readonly take: ReadonlyArray<string>;
    readonly fields: ReadonlyArray<ValueDeclaration>;
}

/** A schema as a contract declares it: an item of the top-level `schemas:` list, named beside its definition. */
export interface SchemaDeclaration extends TransientSchemaDefinition {
    readonly name: string;
}

/** A schema with every field declared in full: what the runtime validates against (`resolveFlowSchemas`). */
export interface ResolvedFlowSchema {
    readonly description?: string;
    readonly fields: ReadonlyArray<ValueDeclaration>;
}

interface FlowCapabilityBase {
    readonly name: string;
    // i18n replaces description (capability descriptions surface in tool catalogs)
    readonly i18n: LocalizedContent;
}

export interface LLMCapability extends FlowCapabilityBase {
    readonly type: 'llm';
    readonly config: {
        readonly prompt_template: string;
        readonly output_schema?: string;
        readonly on_low_confidence?: {
            readonly threshold: number;
            readonly fallback: string;
        };
    };
}

export interface ValidationCapability extends FlowCapabilityBase {
    readonly type: 'validation';
    readonly config: {
        readonly schema_ref: string;
        readonly on_failure?: 'abort_flow' | 'continue';
    };
}

export interface RuleEngineCapability extends FlowCapabilityBase {
    readonly type: 'rule_engine';
    readonly config: {
        readonly rules: ReadonlyArray<{
            readonly condition: string;
            readonly output: Record<string, unknown>;
        }>;
        readonly default?: Record<string, unknown>;
        readonly output_schema?: string;
    };
}

export interface ObservabilityCapability extends FlowCapabilityBase {
    readonly type: 'observability';
    readonly config: {
        readonly captures: string[];
        readonly format?: string;
        readonly target?: string;
    };
}

export interface EventRequestCapability extends FlowCapabilityBase {
    readonly type: 'event_request';
    readonly config: {
        /** The event emit name to publish (must match an events[].emit in the contract). */
        readonly event_name: string;
        /** Optional timeout in seconds before the suspended flow is auto-failed. */
        readonly timeout_seconds?: number;
        /** Optional output schema ref for validating the callback payload. */
        readonly output_schema?: string;
    };
}

export interface ExternalToolCapability extends FlowCapabilityBase {
    readonly type: 'external_tool';
    readonly config: {
        /** `<namespace>.<tool>` of an `mcp_servers[].allowed_tools` entry. */
        readonly tool: string;
        /** The step of the flow the run continues at when the call's outcome is unknown. */
        readonly on_unknown: string;
    };
}

export type FlowCapabilityDefinition =
    | LLMCapability
    | ValidationCapability
    | RuleEngineCapability
    | ObservabilityCapability
    | EventRequestCapability
    | ExternalToolCapability;

/**
 * What a step that runs an ACTION of the tenant's hands its handler. No declared capability
 * stands behind such a step, so the engine names the target by the action: `name` is the action's own
 * name, and it is the identity a pause and its resume match on, as a capability's name is for the
 * steps that run one.
 */
export interface ActionStepTarget {
    readonly type: 'action';
    readonly name: string;
}

/** What a step runs: a declared capability, or an action (`FlowStepDefinition.capability` / `.action`). */
export type FlowStepTarget = FlowCapabilityDefinition | ActionStepTarget;

// ============================================================================
// FLOW POLICIES
// ============================================================================

export type FlowPolicyAction = 'trigger' | 'resume' | 'inspect' | 'read' | 'answer';

export interface FlowPolicy {
    readonly role: string;
    readonly action: FlowPolicyAction;
}

// ============================================================================
// FLOW DEFINITIONS
// ============================================================================

/** An input the assistant extracts from the user's message, typed in the field vocabulary. */
export type FlowTriggerInput = ValueDeclaration;

export interface FlowTrigger {
    readonly type: 'conversational' | 'headless';
    readonly intent?: string;
    readonly confidence_threshold?: number;
    readonly inputs?: readonly FlowTriggerInput[];
}

export interface FlowStepError {
    readonly action: 'abort_flow' | 'fallback' | 'respond_to_user';
    readonly fallback?: unknown;
    // A `respond_to_user` step's reply is semantic content: `i18n[locale].controlMessage`,
    // authored as `flows.<flow>.on_error.<step>.control_message` in the i18n sidecar and hydrated
    // onto the loaded step. There is no structural `instruction`, for the reason `FlowCompletion`
    // has none: it is a deterministic template the user receives verbatim.
    readonly i18n?: LocalizedContent;
}

export interface FlowStepDefinition {
    readonly name: string;
    /** The capability the step runs; absent exactly when `action` is set. */
    readonly capability?: string;
    /** The action of the tenant's the step runs; absent exactly when `capability` is set. */
    readonly action?: string;
    readonly depends_on?: string[];
    readonly condition?: string;
    readonly input: Record<string, unknown>;
    readonly output_key?: string;
    readonly on_error?: FlowStepError;
    // Locale-aware step label/description
    readonly i18n: LocalizedContent;
}

export interface FlowCompletion {
    // `name` is the canonical PK identifier on
    // contract."flows/on_completion"; required in both type and schema.
    readonly name: string;
    readonly condition?: string;
    readonly context_data?: Record<string, string>;
    // Locale-aware completion-step label/description,
    // and the completion's OUTPUT — `i18n[locale].controlMessage`, authored as
    // `flows.<flow>.on_completion.<name>.control_message` in the i18n sidecar. There is no
    // structural `instruction`: a completion reply is a deterministic template the user receives
    // verbatim, localized like a `topic_refusal`'s control message.
    readonly i18n: LocalizedContent;
}

// Flow policies are NOT carried inline under FlowDefinition. The
// canonical location is `authorization.runtime.flows[]`. Runtime consumers
// that need policies attached to a flow read from `RuntimeFlowDefinition`
// (the runtime projection element type), not from this authoring type.
export interface FlowDefinition {
    readonly name: string;
    // i18n replaces description
    readonly i18n: LocalizedContent;
    readonly trigger: FlowTrigger;
    readonly steps: FlowStepDefinition[];
    readonly on_completion?: FlowCompletion[];
}

// ============================================================================
// CONSTRAINTS
// ============================================================================

export interface FlowConstraintDefinition {
    /**
     * The constraint's identity — the PK on `contract.constraints` and the key its i18n labels are
     * indexed by. Carried into the runtime because a violation record has to say WHICH constraint
     * was violated; a run can breach several, and a record naming none of them is a shrug.
     */
    readonly name: string;
    readonly type: string;
    readonly rule: string;
    readonly enforcement: 'strict' | 'advisory';
    readonly applies_to?: string[];
    readonly details?: Record<string, unknown>;
    // Locale-aware constraint label/description
    readonly i18n: LocalizedContent;
}

// The flow-level constraint vocabulary lives in the shared kernel (`domain/constraint-vocabulary.ts`)
// so the parser and the runtime seams can both reach it: a runtime package may not import the
// authoring surface, and a vocabulary only one side can see is not a
// single authority. Re-exported here so every existing importer of this module is untouched.
export * from '../constraint-vocabulary.js';

export interface EventPayload {
    readonly include: string[];
}

// ── Effects — the `do:` list. Discriminated on `type`. ────────────────────────

/** Outbound webhook notification. */
export interface EventWebhookEffect {
    readonly type: 'webhook';
    readonly emit: string;
    readonly payload: EventPayload;
}

/** Start an in-tenant flow via the durable `flow.start` job. */
export interface EventFlowEffect {
    readonly type: 'flow';
    readonly start: string;
    /** absent ⇒ preserve-actor; set ⇒ assumable definer-rights role. */
    readonly as_role?: string;
    /** templated map ({{record.*}}) passed to the started flow. */
    readonly payload: Readonly<Record<string, string>>;
}

/** Send a message on a channel because the record was written. */
export interface EventMessageEffect {
    readonly type: 'message';
    /** An assumable role holding `use` on the channel. */
    readonly as_role: string;
    /** A party: `owner`, or `role:<name>`. Never an address. */
    readonly to: string;
    readonly channel: string;
    /** The id of a template the channel declares. */
    readonly template: string;
    /** Each of the template's variables and the record field it takes. */
    readonly variables?: ReadonlyArray<{ readonly name: string; readonly from: string }>;
}

export type EventEffect = EventWebhookEffect | EventFlowEffect | EventMessageEffect;

// ── Rules — trigger + `when` or `condition` + do[]. Discriminated on `on`. ──────────────────

interface EventRuleBase {
    readonly name: string;
    readonly do: ReadonlyArray<EventEffect>;
}

/** A rule on a record. */
interface RecordRuleBase extends EventRuleBase {
    /** The boolean field of the record that decides the rule, stored or computed: only `true` runs it. Absent, every occurrence does. */
    readonly when?: string;
}

/** Actor-relative trigger qualifier (record.* only). */
export type ActorIs = 'owner' | 'any' | 'other';

export interface RecordCreatedRule extends RecordRuleBase {
    readonly on: 'record.created';
    readonly entity: string;
    readonly actor_is?: ActorIs;
}

export interface RecordUpdatedRule extends RecordRuleBase {
    readonly on: 'record.updated';
    readonly entity: string;
    readonly fields?: string[];
    readonly actor_is?: ActorIs;
}

export interface RecordDeletedRule extends RecordRuleBase {
    readonly on: 'record.deleted';
    readonly entity: string;
    readonly actor_is?: ActorIs;
}

/** Due at a moment of the record's own: `field + offset`, once. `offset` is a signed fixed-length ISO-8601 span. */
interface DueAtField { readonly field: string; readonly offset: string; readonly schedule?: never }
/** Due at each slot of a declared schedule: every live record whose `when` is true, once per slot. */
interface DueBySchedule { readonly schedule: string; readonly field?: never; readonly offset?: never }

/** A record's turn has come: by a moment one of its fields names, or by a schedule's slot. Exactly one of the two. */
export type RecordDueRule = RecordRuleBase & {
    readonly on: 'record.due';
    readonly entity: string;
} & (DueAtField | DueBySchedule);

/** A `record.due` rule whose moment is one of the record's fields: the one kind that arms a row per record. */
export type FieldDueRule = Extract<RecordDueRule, { readonly field: string }>;
/** A `record.due` rule that follows a schedule. */
export type ScheduledDueRule = Extract<RecordDueRule, { readonly schedule: string }>;

export const isFieldDueRule = (rule: { readonly on: string; readonly schedule?: string | null | undefined }): rule is FieldDueRule =>
    rule.on === 'record.due' && rule.schedule == null;
export const isScheduledDueRule = (rule: { readonly on: string; readonly schedule?: string | null | undefined }): rule is ScheduledDueRule =>
    rule.on === 'record.due' && rule.schedule != null;

/** `state.transitioned` is flattened — one rule per `from`→`to`. */
export interface StateTransitionedRule extends RecordRuleBase {
    readonly on: 'state.transitioned';
    readonly entity: string;
    readonly field: string;
    readonly from: string;
    readonly to: string;
}

/**
 * WHICH REQUESTS an approval rule reaches: exactly one selector, never both and never
 * neither, so a rule never matches a kind it did not name.
 *
 *   · `field` (+ optional `from`/`to`) — transition requests on that state field.
 *   · `verb` — write requests holding that verb, raised when a run met a `confirm` guard with
 *     nobody present to answer it.
 */
export type ApprovalRuleSelector =
    | { readonly field: string; readonly from?: string; readonly to?: string; readonly verb?: never }
    | { readonly verb: ApprovalWriteVerb; readonly field?: never; readonly from?: never; readonly to?: never };

/**
 * An approval request was RAISED on this entity — an approval is now pending. Fires on every door
 * that raises one, in the same transaction as the request. It takes no `condition`, because the
 * REST door raises a request without reading the record, so a condition would evaluate over data
 * one door has and the other does not. Its webhook payload is the closed vocabulary
 * `approvalRulePayloadKeys` answers for its selector.
 */
export type ApprovalRequestedRule = EventRuleBase & {
    readonly on: 'approval.requested';
    readonly entity: string;
} & ApprovalRuleSelector;

/**
 * An approval request passed its deadline with nobody deciding it: it is `expired`. The
 * same selector, the same reasons for taking no `condition` and webhook effects only, as
 * {@link ApprovalRequestedRule}.
 */
export type ApprovalExpiredRule = EventRuleBase & {
    readonly on: 'approval.expired';
    readonly entity: string;
} & ApprovalRuleSelector;

/** Inbound system event: a platform-plane fact triggers declared
 *  rules. `event` is the plane-vocabulary occurrence name (no `entity` — it is
 *  not a record occurrence); `condition` reads bare fields over the event
 *  payload, effects bind `{{event.<field>}}`/`{{actor}}`.
 *
 *  `flow` is a typed, optional scope selector for `flow.*`
 *  events — it names the declared flow whose completion the rule reacts to. It
 *  is a SCOPED selector over the reserved `flow` payload key (NOT the old generic
 *  binding column, since removed): the matcher fires the rule only when the
 *  completing flow's name equals `flow`. A `flow == '<name>'` condition remains a
 *  valid alternative (e.g. to react to several flows via `||`); one of the two is
 *  required for a `flow.*` rule (contract-validator-flow.ts). */
export interface SystemEventRule extends EventRuleBase {
    readonly on: 'system.event';
    readonly event: string;
    readonly flow?: string;
    /** The declared schedule a `schedule.fired` rule reacts to; required there, refused elsewhere. */
    readonly schedule?: string;
    /** optional L0 rules-DSL expression over the payload, evaluated fail-closed. */
    readonly condition?: string;
}

/** A rule whose occurrence is of a record, and which its `when` field decides. */
export type RecordEventRule = RecordCreatedRule | RecordUpdatedRule | RecordDeletedRule | RecordDueRule | StateTransitionedRule;

const RECORD_TRIGGERS: ReadonlySet<string> = new Set<RecordEventRule['on']>([
    'record.created', 'record.updated', 'record.deleted', 'record.due', 'state.transitioned',
]);

/** Whether a rule is one on a record, and so may name the boolean field that decides it. */
export const isRecordEventRule = (rule: EventRule): rule is RecordEventRule => RECORD_TRIGGERS.has(rule.on);

export type EventRule =
    | RecordCreatedRule
    | RecordUpdatedRule
    | RecordDeletedRule
    | RecordDueRule
    | StateTransitionedRule
    | ApprovalRequestedRule
    | ApprovalExpiredRule
    | SystemEventRule;

// ============================================================================
// JSON UTILITY TYPES
// ============================================================================

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

// ============================================================================
// FLOW RUNTIME TYPES (execution-time abstractions)
// ============================================================================

export interface FlowTriggerData {
    readonly user_message: string;
    readonly [key: string]: unknown;
}

export interface FlowExecutionContext {
    readonly tenant_name: string;
    readonly actor_id: string;
    readonly actor_type: 'user' | 'system' | 'scheduled';
    readonly roles: string[];
    readonly session_id: string;
    /**
     * The flow instance (run) executing, when it has one. A step that waits on something outside
     * the run — an `event_request` callback — is identified by (instance, step), never by session:
     * a session can host several runs of the same flow, one after another.
     */
    readonly flow_instance_id?: string | undefined;
    /**
     * The step being executed, set by the engine on each handler call. A capability can back
     * several steps of one flow, so a step that waits on something outside the run is identified
     * by the STEP, never by the capability it runs.
     */
    readonly step_name?: string | undefined;
    /**
     * The acting PARTY, carried so a flow step's governed write can
     * still say WHICH visitor it acts for.
     *
     * `actor_id` cannot: every party token is minted `user_name: 'anonymous'`. Without
     * these, every write executed BY A FLOW reached the write floor party-blind — the
     * confirmation digest bound `party_ref: null` for all visitors alike, so one
     * visitor's consent token verified another's write, and the gatekeeper evidence row
     * recorded a NULL party. The conversational tool path was fixed for exactly this and
     * the flow path is the same seam one layer over.
     *
     * Both or neither; a pseudonym only means something inside its channel.
     */
    readonly channel_name?: string | undefined;
    readonly party_ref?: string | undefined;
    readonly scope: import('./llm-service.js').ConversationScope;
    /**
     * Actions declared by the active tenant. Threaded into the flow
     * context so the action step handler can resolve
     * a step's `action` to the underlying `(entity, type)` operation. Optional
     * on the type — when absent, an action step fails closed and writes nothing.
     */
    readonly tenant_actions?: ReadonlyArray<import('../type-modules/actions-and-process-model-runtime.js').ActionDefinitionRuntime> | undefined;
    /**
     * Definer-rights: the assumable role a `flow` effect
     * declared via `as_role`. Set ONLY on the headless `flow.start` path; threaded
     * to the entity-write authz (via `ExecutionContext`/`UserContext.assumed_role`)
     * so the write is authorized as this role, not the triggering actor's roles.
     */
    readonly assumed_role?: string | undefined;
    /**
     * who this run is on behalf of, when that is not its actor (`runOriginOf`). Provenance
     * only — threaded to the write's `UserContext.origin` through `ExecutionContext.origin`, never
     * an authorization input.
     */
    readonly origin?: import('./permission.js').OriginIdentity | undefined;
    /**
     * Confirmation-in-flow: whether this run has NO interactive operator
     * turn. Conversational start/resume set this `false`; the headless task-worker
     * `flow.start`/`flow.resume` paths set `true`. On a `requires_confirmation`
     * write the entity-action handler SUSPENDS + surfaces the challenge when this
     * is explicitly `false`, and FAILS LOUD otherwise (a flow step cannot itself
     * supply interactive consent). Fail-closed: suspend fires only on `false`.
     */
    readonly headless?: boolean | undefined;
    /**
     * Confirmation-in-flow: the floor-issued bound consent token, scoped
     * by the resume wrapper to ONLY the paused step's re-execution on the
     * confirming turn, so the write floor consumes it and applies the write.
     * Never set on a first execution.
     */
    readonly confirmation_token?: ConfirmationToken | undefined;
    /**
     * the approval request a held write was approved on, scoped by the resume wrapper to
     * ONLY the paused step's re-execution, so the write seam admits that one write against it
     * and spends it. Never set on a first execution.
     */
    readonly approved_request_id?: string | undefined;
    /**
     * The locale this run answers in. A conversational start takes the request's effective
     * locale and persists it on `flows/instances.locale`, so every resume of the instance — the
     * headless one included, which has no request — answers in the locale the run began in.
     * Absent ⇒ canonical. `resolveCompletion` reads it to choose the reply's `control_message`.
     */
    readonly locale?: import('../../parser/locale.js').Locale | undefined;
    readonly [key: string]: unknown;
}

export interface FlowStepResult {
    readonly success: boolean;
    readonly output?: unknown;
    readonly error?: string;
    /**
     * a failure NO `on_error` branch may absorb: the run ends on it. A step's `fallback`
     * supplies a value so the DAG can continue past a step that could not do its work; it must
     * never continue past a write a guard required a human for and nobody gave, or past an
     * approved write that could not be carried out — either would let the run complete as if the
     * write had happened.
     */
    readonly aborts_run?: true;
    /**
     * An `external_tool` step's call may have left and nobody knows whether it arrived: the step is
     * NOT re-run — a call that may have left is never sent again — and the run continues at the capability's
     * `on_unknown` step, with the call's outcome readable as unknown. Carried by a failed result, so an engine
     * that does not branch on it fails the step rather than run past a call it cannot vouch for.
     */
    readonly unknown_outcome?: true;
    readonly response_to_user?: string;
    readonly suspended?: boolean;
    readonly suspension_reason?: string;
    /**
     * Confirmation-in-flow: a step suspended awaiting operator confirmation
     * surfaces the challenge (incl. the bound token) HERE — NOT in `output`. This keeps
     * the token out of `state`/`saved_state` and out of the FlowStepCompleted event
     * (which carries `output`), so it never reaches a persisted/LLM-facing surface.
     */
    readonly confirmation?: ConfirmationChallenge;
    /**
     * The governed ACTION the paused step invokes (a step's `action`). Resolved by the action step
     * handler. Affirmation matches the ADVERTISED action (`action.suspend_environment`),
     * so it is the action's name that is carried here.
     */
    readonly confirmation_action_name?: string;
    /**
     * The RECORD the paused write targets — the step's resolved `id` parameter
     * (entity tools always address a record by integer `id`), stringified.
     *
     * Affirmation is target-scoped: a re-emitted action affirms this pause only when it
     * names this same record. Without it the match is name-only, and "suspend environment A"
     * paused + "suspend environment B" asked would resume A's instance against the wrong target.
     * Absent for a paused write that addresses no prior record (a create), which cannot
     * establish target identity this way and so is affirmed only by re-triggering the flow.
     */
    readonly confirmation_record_id?: string;
    /**
     * HITL: the approval request this step's governed write CREATED, surfaced here —
     * NOT read back out of `output`.
     *
     * The resume used to find it by scanning saved state for a `approvalRequestCreated` key
     * under each step's `output_key`. That had two costs. It could not see a step with NO
     * `output_key` at all — the schema makes it optional — so such a step paused with no marker,
     * no gate, and a fresh escalation every turn. And it read a key sitting at the same level as
     * every tenant column of the record just written, where a tenant column of the same name
     * collides with it.
     *
     * DECLARED BY THE HANDLER, which is the one place that knows a suspension is a HITL
     * escalation rather than a confirmation (`confirmation`, above) or an event callback — those
     * two resume by RE-EXECUTING the step, and only this one resumes by injecting an outcome.
     */
    readonly approval_request_id?: string;
    /**
     * The callback an `event_request` step suspended on — a new one, or the same pending one a
     * resumed run waits on again. Declared by the handler for the reason `approval_request_id`
     * is: the pause writes what the run waits on in its own transaction, and that has to come from the
     * engine's own suspension, never from state a caller can write.
     */
    readonly awaited_callback_id?: string;
}

/** Confirmation-in-flow: a flow paused awaiting operator confirmation. Carries
 *  the challenge (with token, transient — never persisted) + the paused capability the
 *  confirming turn re-executes with the token.
 *
 *  THREE names travel together here and none is interchangeable:
 *    - `challenge.action_name` — the GUARD that fired (a check name, or an encoded
 *      transition `<field>__<from>__<to>`). Explains WHY the write paused.
 *    - `capability_name` — the flow STEP's capability (`cap_suspend_environment`). Identifies
 *      which step to re-execute.
 *    - `action_name` — the governed ACTION that capability invokes (`suspend_environment`).
 *      The ADVERTISED intent an operator re-emits to affirm, and the only one of the
 *      three that affirmation may be matched against.
 *
 *  The action name says WHAT was paused; it does not say on WHICH record — so
 *  `record_id` travels with it, and affirmation requires both to match. */
export interface FlowConfirmationSuspension {
    readonly challenge: ConfirmationChallenge;
    readonly capability_name: string;
    /**
     * The paused STEP's name — what `FlowResult.completed_steps` records when the step runs. A
     * capability can back several steps, so the capability alone cannot say whether the step a
     * decision confirmed is the one a later run completed.
     */
    readonly step_name: string;
    /** The action's name, as advertised. */
    readonly action_name?: string;
    /** The record the paused write targets — see `FlowStepResult.confirmation_record_id`. */
    readonly record_id?: string;
}

export interface FlowResult {
    readonly success: boolean;
    readonly state: Record<string, unknown>;
    readonly response?: string;
    readonly error?: string;
    readonly failed_step_name?: string;
    readonly completed_steps: string[];
    readonly skipped_steps: string[];
    readonly suspended?: boolean;
    /**
     * The step a SUSPENDED run stopped at, and why. The engine does not append `FlowPaused`; the
     * pause write does, in its own transaction, and these are what it records.
     */
    readonly paused_step_name?: string;
    readonly suspension_reason?: string;
    /**
     * Wall-clock duration of the run, set by the engine on every path it returns from.
     *
     * It exists because the terminal `FlowCompleted` payload carries it and the engine no longer
     * builds that payload — the terminality primitive does, from this result. Optional rather than
     * required because a SYNTHESIZED result (a HITL rejection, an abandoned flow) never executed a
     * DAG and has no duration to report; omitting it says that, where a `0` would claim an
     * instantaneous run.
     */
    readonly duration_ms?: number;
    /** Confirmation-in-flow: present when the run suspended on a confirmation
     *  blocker. Transient (not part of `state`), consumed by the lifecycle layer. */
    readonly pendingConfirmation?: FlowConfirmationSuspension;
    /** HITL: present when the run suspended on an approval request awaiting approval.
     *  Transient (not part of `state`), consumed by the lifecycle layer, which turns it into the
     *  durable `__paused_transition` marker. */
    readonly pendingTransition?: FlowTransitionSuspension;
    /** Present when the run suspended on an `event_request` callback; transient, like the two
     *  above. The pause records it as what the run waits on (see {@link FlowPauseAwaiting}). */
    readonly pendingCallback?: FlowCallbackSuspension;
}

/** A flow paused on an external callback. */
export interface FlowCallbackSuspension {
    readonly callback_id: string;
}

/**
 * What a paused run waits on, written on the run itself by the pause (`flows/instances`):
 *
 * - an approval request the pause links to the run, or a callback of the run's own — the run
 *   suspended on it;
 * - `'unchanged'` — a pause that RELEASES a claimed run without carrying it forward (a release
 *   before execution, a failure, a hold at the gate, a defer) still waits on what it waited on.
 *   A release that said `null` here buried the run: its answer had already landed, the settle hook
 *   had already fired, and nothing would look at the run again;
 * - a confirmation its step was challenged on — nothing the sweep can answer, since only the user's
 *   decision can, and written so a turn that finds the run held with no challenge in its session can
 *   ask again: the row keeps it sealed under the run's key, never in the run's state;
 * - `null` — the run waits on nothing the sweep can answer (a user's reply).
 *
 * The resume sweep wakes a paused run whose request is decided or whose callback has settled by
 * reading this, never by comparing timestamps.
 *
 * REQUIRED AND A UNION at every pause: an optional argument a pause forgot would compile and
 * reproduce the defect.
 */
export type FlowPauseAwaiting =
    | { readonly approval_request_id: string }
    | { readonly callback_id: string }
    | { readonly confirmation: FlowConfirmationSuspension }
    | 'unchanged'
    | null;

/**
 * HITL: a flow paused on an approval request awaiting an approver's decision.
 *
 * The counterpart of {@link FlowConfirmationSuspension}, and deliberately shaped like it: the
 * lifecycle layer reads this transient field and writes the durable marker, rather than the
 * marker being reconstructed by scanning state for a key the tenant's own record also populates.
 *
 * `output_key` IS OPTIONAL, and that is the whole point of the type. The resume short-circuits the
 * paused step by CAPABILITY — `wireCapabilityHandlers` matches `capability.name` — so a step with
 * no output slot resumes correctly; the slot only decides whether the injected decision is also
 * readable by downstream steps, which a step declaring no output was never offering anyway. The
 * confirmation blocker already keyed off the capability for exactly this reason and says so; the
 * transition path did not follow, so the shape it could not express paused into a run that
 * re-escalated once per turn, unbounded.
 */
export interface FlowTransitionSuspension {
    /** The flow STEP's capability — what the resume matches to short-circuit it. */
    readonly capability_name: string;
    /** The request an approver must decide before this run may continue. */
    readonly approval_request_id: string;
    /** Where the decision lands in state. Absent when the step declares no output. */
    readonly output_key?: string;
}

/**
 * A capability handler executes a single flow step.
 * Implemented per step target (action, llm, validation, etc.)
 */
export type CapabilityHandler = (
    capability: FlowStepTarget,
    resolvedInput: Record<string, unknown>,
    flowContext: FlowExecutionContext,
) => Promise<FlowStepResult>;

/**
 * Optional event emitter for flow lifecycle events.
 * When provided, the engine calls it at key lifecycle points (start, step complete,
 * step fail, completion, failure). The emitter is fire-and-forget — errors are logged
 * but do not abort the flow.
 */
export interface FlowEventEmitter {
    emit(event: FlowLifecycleEvent): Promise<void>;
}

/**
 * The PERSISTED flow-event vocabulary — every value `evidence."flows/events".event_type` can
 * hold. Declared ONCE, here, and derived downward: the data-access persistence type equals this
 * set, and `FlowLifecycleEvent['type']` is the proper subset the ENGINE emits. Before this was
 * one declaration it was three, and they disagreed — the engine could emit `FlowStepSkipped`
 * and neither persistence declaration admitted it.
 *
 * `FlowStepAlreadyCompleted` is what a resume writes for a step it does NOT execute because an
 * earlier run of the same instance did. It is a distinct kind and not a `FlowStepSkipped`, because
 * those answer different questions: skipped means the step's condition was false in THIS run,
 * already-completed means the work exists under another run. Without it, a resume left no trace at
 * all for such a step, which forced the audit verifier to fold `audited` across every run of the
 * instance — and that fold silently excuses a LOST record in the run being judged, which is the one
 * condition the control exists to catch.
 *
 * `FlowConstraintViolated` is in this set and deliberately NOT in the engine's: the audit-trail
 * verifier writes it through the evidence port from OUTSIDE the engine, so typing the engine's
 * emitter to accept it would let `safeEmit` take an event the engine can never produce. It
 * records a failure of EVIDENCE — never a failure of the flow.
 *
 * `FlowCompleted`/`FlowFailed` are excluded from the engine's set for the same reason and a
 * stronger one. Terminality is FOUR obligations — fence the claim, write the status, append the
 * terminal record, run the audit check — and the engine can discharge exactly one of them. When it
 * emitted the terminal record itself, that irretractable chain-bound write happened BEFORE the
 * retryable fenced status write, so an evicted execution recorded the end of a run it no longer
 * owned. Excluding the two kinds here is what makes that unrepresentable rather than merely
 * discouraged: `safeEmit({ type: 'FlowCompleted' })` inside the engine is a type error, and the
 * only construct that can produce them is the terminality primitive that also owns the other three.
 */
export type FlowEventKind =
    | 'FlowStarted' | 'FlowStepCompleted' | 'FlowStepFailed' | 'FlowStepSkipped'
    | 'FlowStepAlreadyCompleted'
    | 'FlowPaused' | 'FlowResumed' | 'FlowCompleted' | 'FlowFailed'
    | 'FlowConstraintViolated' | 'FlowConstraintUnverifiable';

/** The one kind the verifier writes and the engine cannot. */
export const FLOW_CONSTRAINT_VIOLATED = 'FlowConstraintViolated' as const satisfies FlowEventKind;

/** What the ENGINE emits: the persisted vocabulary minus the verifier's record. Derived. */
/**
 * The verifier could not reach a verdict, which is NOT the same claim as a breach.
 *
 * A run whose evidence log is known to be short cannot be certified clean and has not been shown
 * to be in breach either. Recording that as `FlowConstraintViolated` made the two
 * indistinguishable to the field a reader actually filters and aggregates on — so unverifiable
 * runs would have been counted as violations, and a genuine breach diluted by them.
 */
export const FLOW_CONSTRAINT_UNVERIFIABLE = 'FlowConstraintUnverifiable' as const satisfies FlowEventKind;

/** The end of a run, appended by the terminality primitive and by nothing else. */
export const FLOW_COMPLETED = 'FlowCompleted' as const satisfies FlowEventKind;
export const FLOW_FAILED = 'FlowFailed' as const satisfies FlowEventKind;

/**
 * The two kinds that record a run ENDING. Only the terminality primitive may append them, because
 * appending one is meaningless unless the fenced status write that precedes it landed.
 */
export type FlowTerminalEventKind = typeof FLOW_COMPLETED | typeof FLOW_FAILED;

/**
 * What the ENGINE emits: the persisted vocabulary minus the verifier's own records and minus
 * terminality. Derived, so a kind can never be added to one and forgotten in the other.
 */
export type FlowEngineEventKind = Exclude<
    FlowEventKind,
    typeof FLOW_CONSTRAINT_VIOLATED | typeof FLOW_CONSTRAINT_UNVERIFIABLE | FlowTerminalEventKind | typeof FLOW_PAUSED
>;

/**
 * A SUSPENSION, appended by the pause write that makes it true and by nothing else.
 *
 * Appended before the fenced pause write, a lost fence would leave a `FlowPaused` for a pause that
 * never landed. It rides `pauseInstance`, in that write's transaction, and the engine cannot spell
 * it: it is outside {@link FlowEngineEventKind}.
 */
export const FLOW_PAUSED = 'FlowPaused' as const satisfies FlowEventKind;

export interface FlowLifecycleEvent {
    readonly type: FlowEngineEventKind;
    readonly flow_name: string;
    readonly step_name?: string;
    readonly output_key?: string;
    readonly duration_ms?: number;
    readonly payload?: Record<string, unknown>;
}

export interface FlowEngineDeps {
    readonly capabilityHandlers: Record<string, CapabilityHandler>;
    readonly schemas?: Record<string, ResolvedFlowSchema>;
    /** Optional shared state object. When provided, the engine mutates it in-place
     *  so that capability handlers referencing the same object see live state. */
    readonly initialState?: Record<string, unknown>;
    /**
     * Where every lifecycle record goes. REQUIRED: a run that cannot record what it does does not
     * run, and an append that fails ends the run `failed` rather than being swallowed.
     */
    readonly eventEmitter: FlowEventEmitter;
    /**
     * Claim-ownership lease (fencing): when this returns
     * true the engine aborts BEFORE starting the next step. The resume path sets
     * it from a failed heartbeat (the owner was evicted) so a revived zombie stops
     * before further side effects.
     */
    readonly isAborted?: () => boolean;
    /**
     * The steps this INSTANCE has already completed, from `flows/instances.completed_steps`.
     *
     * A resume re-enters `executeFlow` over the whole DAG, and the engine used to start
     * `completedSteps` empty — so every step before the pause point executed a second time.
     * Measured live: a resumed run re-attempted the record-CREATING step it had already
     * completed. Seeding this makes the engine skip what is already done instead of replaying it.
     *
     * Absent ⇒ a fresh run, which has completed nothing. `initialState` is NOT a substitute: it
     * carries a step's OUTPUT, and a step with no `output_key` leaves nothing there at all.
     */
    readonly completedSteps?: readonly string[];
}
