// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Tool catalog domain types
 *
 * Types for per-tenant dynamic MCP tool generation.
 */

import { isPersonNameField, type ConstraintKind } from '@zarel-ai/core';
import type { Locale } from '../../parser/locale.js';
import { resolveLocaleLabel, resolveLocaleValues } from '../resolve-locale-label.js';
import { resolveReferenceDisplayField, type DisplayFieldEntity } from '../resolve-display-field.js';
import { recordToolName } from '../../schemas/mcp-tool-names.js';
import { initialStateOf } from '../../parser/field-value-domain.js';
import type { ModelVisibility } from '../model-visibility.js';
import { PolicyAction } from './permission.js';
import type { ContractSectionName } from './authorization.js';
import type { FieldRecord } from './schema.js';
import type { FieldBinding } from './binding.js';
import type { SortSpec } from './record.js';
import type { EntityOperationTexts } from './entity-operations.js';
import type { RefusalWords } from './validation-violation.js';

// ============================================================================
// TOOL CATALOG TYPES
// ============================================================================

export interface TenantToolCatalog {
    readonly tenant_name: string;
    readonly entities: EntityToolDefinition[];
    /**
     * Dynamic state-machine tool descriptors.
     * One descriptor per (entity, field) pair whose `transitions[]` is non-empty.
     * Sorted lexicographically by (entity_name, field_name) for deterministic
     * prompt snapshots.
     */
    readonly transitions: TransitionToolDescriptor[];
    /**
     * The `(entity, verb)` pairs whose GENERIC `<verb>_<entity>` tool the registrar withholds
     * because an exposed action alias serves that pair instead, each with the alias's own
     * name. The generic is REPLACED, not deleted, so the collision `superRefine` swaps one for
     * the other rather than dropping the pair — an alias may legally be named after the generic
     * it replaces, and dropping it there would hide a real duplicate registration.
     *
     * OPTIONAL, AND OMITTING IT FAILS CLOSED. A builder that does not supply it gets the
     * behaviour this field was added to correct — every granted verb counted, aliased or not —
     * which refuses MORE, never less. An optional field whose absence opened a hole would be the
     * wrong shape for a rule about what may be registered; this one cannot.
     *
     * IT IS READ BY ONE PARSE AND WRITTEN BY ONE BUILDER, and a reader of this type cannot tell
     * that from the type, so it is written here. `TenantToolCatalogSchema.safeParse` is called in
     * exactly one place — `contract-to-catalog.ts` — and that is the same function that fills this
     * in. `mcp-server`'s `upsertCatalog` constructs a `TenantToolCatalog` without it, and never
     * parses one: it caches what `getToolCatalogProjection` already produced through the builder
     * above. So the two cannot disagree today. The shape a purist would prefer is a second
     * argument to the rule rather than a field on the data — zod has no parse context to carry
     * one, which is the whole reason it rides here, and that is a limitation of the seam and not
     * a claim that data was the right home for it.
     */
    readonly aliased_record_pairs?: ReadonlyArray<{
        readonly entity: string;
        readonly verb: string;
        readonly alias_name: string;
    }>;
}

/**
 * Metadata describing the three dynamic MCP tools emitted for a single
 * (entity, field) pair whose `transitions[]` block is non-empty.
 */
/**
 * Per-transition projection of a `StateMachineTransition` exposed to UIs through
 * the catalog. UIs read this to drive trigger / dialog UX.
 *
 * `requires_reason` is omitted when the underlying flag is `false` or absent
 * to keep payloads compact.
 */
export interface Transition {
    readonly from: string;
    readonly to: string;
    readonly requires_reason?: boolean;
}

/**
 * A tenant-catalog transition with the roles that may take it, as declared (`roles`, pseudo-roles
 * included; empty when the transition declares none). Only the tenant catalog carries it: a per-user
 * projection reads it to answer {@link ActorTransition} and never forwards it.
 */
export interface GovernedTransition extends Transition {
    readonly roles: readonly string[];
    /** The named actions this transition may be taken through; absent ⇒ none. */
    readonly actions?: readonly string[];
    /**
     * The roles the contract grants `approve` on this transition (pseudo-roles never decide): who a request for it waits for.
     * Empty ⇒ nobody decides it, so no request for it can be raised. Only the tenant catalog carries it, as `roles`.
     */
    readonly approvers?: readonly string[];
    /** Taking it opens a payment (`opens`): a role it allows takes it and the write opens the payment, so no request traverses it. */
    readonly opens_payment?: true;
}

/**
 * A transition THIS actor may take, as the floor judges it from the transition's `roles`. An
 * transition only an `owner` role grants is `when_owner`: the actor takes it on a record it owns, which a
 * catalog built without a row cannot know, so a surface holding the row answers it. The floor
 * still judges every request, its guards included.
 */
export interface ActorTransition {
    readonly from: string;
    readonly to: string;
    readonly requires_reason?: true;
    readonly when_owner?: true;
    /**
     * The named actions this transition may be taken through; absent ⇒ no named action takes it.
     * A form rendered for an action offers only the transitions that name it.
     */
    readonly actions?: readonly string[];
}

export interface TransitionToolDescriptor {
    /**
     * The roles whose `update` grant writes the field, on any of its transitions: who may RAISE a request for one (the raise asks the floor
     * for the authority to update the field, and the transition judges the rest). Only the tenant catalog carries it.
     */
    readonly requesters?: readonly string[];
    /** Whether the `owner` pseudo-role's `update` grant writes the field: its owner may raise a request for their own records. Only the tenant catalog carries it. */
    readonly requested_by_owner?: boolean;
    readonly entity_name: string;
    readonly field_name: string;
    /** `request_{entity}_{field}_transition` */
    readonly request_tool_name: string;
    /** `list_{entity}_{field}_pending_approval_requests` */
    readonly list_pending_tool_name: string;
    /** Distinct `to` values across all transitions of the field, in declaration order. */
    readonly target_states: readonly string[];
    /**
     * Per-transition projection. Parallel to `target_states` and
     * carries the `requires_reason` flag UIs need to drive correct UX, and each transition's
     * `roles`, which only a per-user projection reads.
     * Order mirrors YAML declaration order; not deduplicated.
     */
    readonly transitions: readonly GovernedTransition[];
    /**
     * `R(entity, field)` — named-role union.
     * Named roles only, excludes `owner | public | system`.
     * Empty when every transition is system-only (default-deny).
     */
    readonly roles_union: readonly string[];
    /**
     * Pseudo-role visibility, kept separate from
     * the named-role union so the per-user filter can honor them coarsely:
     *   `visible_to_public` — some transition is gated `public` → visible to everyone
     *      (incl. the anonymous session).
     *   `visible_to_owner` — some transition is gated `owner` → visible to any
     *      AUTHENTICATED actor (holds ≥1 non-`public` role); per-record ownership
     *      is enforced at drive time, not at catalog projection.
     */
    readonly visible_to_public: boolean;
    readonly visible_to_owner: boolean;
    readonly field_label?: string;
    readonly field_description?: string;
    /** Forward-compat hook; V1 unused, defaults false. */
    readonly inspect: boolean;
}

export interface EntityToolDefinition {
    readonly name: string;
    readonly label: string;
    readonly description?: string;
    /** What each generic record verb is for, resolved for the catalog's locale; the tool of a verb answers it. */
    readonly operations?: EntityOperationTexts;
    readonly actions: ActionToolDefinition[];
    readonly fields: FieldToolDefinition[];
    /** The entity's declared list order, when it declares one. Omitted when it does not. */
    readonly default_sort?: ReadonlyArray<SortSpec>;
    /** The field naming what the entity's free times are asked of (the professional, the room): its hours exclusion's `over`. */
    readonly availability_over?: string;
}

export interface ActionToolDefinition {
    readonly action: PolicyAction;
    readonly roles: string[];
    readonly fields?: string[];
}

export interface FieldToolDefinition {
    readonly name: string;
    readonly label?: string;
    readonly description?: string;
    readonly type: string;
    readonly required: boolean;
    readonly config?: Readonly<Record<string, unknown>>;
    readonly options?: string[];
    /**
     * Enum value → localized display label, resolved from the field's i18n
     * sidecar at projection time (requested locale → canonical `en`). Present
     * only for enum fields; options with no authored label are omitted, so
     * consumers MUST fall back to the raw `options` code when a key is absent.
     */
    readonly values?: Readonly<Record<string, string>>;
    readonly default?: unknown;
    readonly references?: string; // Target entity name for reference/reference[] types
    /**
     * The effective display field of the *referenced* entity for a
     * reference/reference[] field — the field a client labels/searches the
     * target by. Resolved server-side via
     * `resolveReferenceDisplayField` (per-reference override → target entity
     * display_field → first `unique` field). Omitted when unresolvable or when
     * the projection has no entity lookup (e.g. LLM tool synthesis).
     */
    readonly display_field?: string;
    readonly constraints?: Record<string, unknown>; // Closed, type-aware value conformance (snake_case; `unique` absorbs is_unique)
    readonly compute?: { expression: string; strategy: 'write' | 'read'; cache: boolean };
    readonly binding?: FieldBinding; // Parameter binding — tells the reasoner the value is server-authoritative / constrained
    /**
     * The field is `personal` (ADR-0153 D1): its value is sealed and never read by the database, so
     * a list is filtered and sorted by it in the application, by the operators `SEALED_FILTER_OPS` and
     * `SEALED_TEXT_FILTER_OPS` name (ADR-0153 Amendment 20). Whether the model may filter or sort by it
     * is `model_hidden`'s rule, not this mark's. Omitted when the field is not personal.
     */
    readonly personal?: true;
    /**
     * The contract declares the field hidden from the model (`model:` `reference` or `absent`): a
     * filter or a sort by it would tell the value the policy withholds, one question at a time, so the model
     * door refuses both. Omitted when the model may see it.
     */
    readonly model_hidden?: 'reference' | 'absent';
    /**
     * Why a list can neither be filtered nor sorted by this field: a read-strategy computed field
     * whose value SQL cannot compute for every row as the expression engine does
     * (`lowerComputedValue`), which the list door refuses, so a client must not offer either. Omitted when a list may name it.
     */
    readonly not_queryable?: string;
    /**
     * The field is governed by a state machine (it declares `transitions`), and `initial` is the
     * state every record of it is born at — its declared `default`, which publish requires and
     * requires to leave by some transition. A create therefore takes no value for it (`verbInputFields`),
     * and a surface may show the initial state read-only; a later state is reached by a transition.
     * Omitted when the field declares no transition.
     */
    readonly governed?: { readonly initial: string };
}

// ============================================================================
// USER-FILTERED TOOL CATALOG TYPES
// ============================================================================

/**
 * A single action that the user is permitted to perform on an entity.
 */
export interface UserVisibleAction {
    readonly action: PolicyAction;
    /** True if the user only has owner-scoped capability (e.g. tickets:read:owner) */
    readonly owned_only: boolean;
    /**
     * A write verb (create, update, delete) carrying at least one named action, so the bare
     * `/runtime/records` surface refuses its generic write `action_required`, and the verb is
     * performed through `POST /runtime/actions/:name` — one of `dispatchable_actions[]` — instead.
     * Derived from the write floor's own predicate (`bareWriteRequiresNamedAction`), so a
     * UI reads the server's answer rather than recomputing its rule. Omitted otherwise — a read or
     * list never reaches the floor, so an action typed on one refuses nothing there.
     */
    readonly requires_named_action?: true;
}

/**
 * An entity with the subset of tools visible to a specific user.
 */
export interface UserVisibleEntityTool {
    readonly entity_name: string;
    readonly entity_label: string;
    readonly description?: string;
    /** Actions filtered to those the user's roles are permitted to perform */
    readonly actions: UserVisibleAction[];
    /** Full field list for the entity (always included) */
    readonly fields: FieldToolDefinition[];
    /** Derived MCP tool names, e.g. ["create_tickets", "get_tickets", "list_tickets"] */
    readonly tool_names: string[];
    /**
     * The order a list of this entity comes back in when its caller names none — the entity's
     * declared `default_sort`. Omitted when it declares none, and the list is then ordered
     * by the store's own fallback, which a client does not restate.
     */
    readonly default_sort?: ReadonlyArray<SortSpec>;
}

/**
 * Per-tenant role declaration. Always projected for every caller —
 * read-only metadata used by UIs to render role pickers and label other
 * catalog references. Editing is gated separately by the `roles`
 * contract-section policy (surfaced to UIs via {@link UserToolCatalog.admin_sections}).
 */
export interface UserVisibleRole {
    readonly name: string;
    readonly label?: string;
    readonly description?: string;
}

/**
 * Per-tenant flow declaration projected for users with `inspect`
 * grant on the flow, or `trigger` on it (closed by default). Only carries the
 * rendering inputs the dashboard sidebar needs — full editable shape is
 * fetched elsewhere.
 */
export interface UserVisibleFlow {
    readonly name: string;
    readonly description?: string;
}

/**
 * The complete per-user tool catalog: tenant and user context + visible entities.
 */
export interface UserToolCatalog {
    readonly tenant_name: string;
    readonly user_name: string;
    readonly user_roles: string[];
    readonly entities: UserVisibleEntityTool[];
    /**
     * Filtered projection of `TenantToolCatalog.transitions`.
     * Trio-coupled visibility: a descriptor is
     * present in full or absent entirely. The three tool names also appear
     * in `entities[*].tool_names` for the matching entity (parity invariant).
     */
    readonly transitions: UserVisibleTransitionTool[];
    /**
     * THE TOOL SURFACE — every EXPOSED action the user may dispatch, which is exactly what
     * `mcp-server` registers as an alias. Optional: omitted when zero entries.
     *
     * `expose_as_mcp_tool: true` AND the underlying `(entity, verb)` granted. Not "the first
     * action for the pair", which is what it once was: three seams answered "which action
     * owns this pair?" differently, and a contract declaring an unexposed action ahead of an
     * exposed one made this field name a tool nothing registers while omitting the one that
     * exists. There is no per-pair dedup — `mcp-server` registers an alias for every exposed
     * action, so a pair may legitimately carry two.
     *
     * NOT THE PROMPT'S ACTION LIST — that is `ActionRuntimeProjection.actions`, read at the
     * orchestrator — and NOT the dispatchable list either: see `dispatchable_actions` below, which
     * is what a UI offering action buttons must read.
     */
    readonly actions?: readonly UserVisibleActionTool[];
    /**
     * EVERY GRANTED ACTION, exposure irrelevant — what the user may DISPATCH by name through
     * `POST /runtime/actions/:name`, whether or not an MCP tool carries it.
     *
     * The sibling of `actions[]`, and the reason that field can be the tool surface without
     * losing anything: an unexposed action has no tool, and it is still dispatchable. The React
     * UI's action buttons read THIS one — the bare `/runtime/records` surface sets
     * `enforceNamedActionRouting`, so a verb carrying a named action answers `action_required`
     * there, and a UI that lost the button would leave the verb unperformable.
     *
     * Optional: omitted when zero entries.
     */
    readonly dispatchable_actions?: readonly UserVisibleActionTool[];
    /** Declared roles in the tenant contract (read-only metadata). */
    readonly roles: readonly UserVisibleRole[];
    /** Flows the user can `inspect` or `trigger` (closed by default). */
    readonly flows: readonly UserVisibleFlow[];
    /**
     * The contract sections on which the user's roles
     * hold an `update` policy. The dashboard derives admin **mutation** pages
     * (Roles, Flows, Authorization/Policies, State-machines, Settings)
     * and the admin-tier pages (Imports, API-keys) from this — replacing the
     * retired `edit_*` / `manage_imports` / `manage_api_keys` capability codes.
     * Derived purely from `authorization.spec.{section}.policies`.
     */
    readonly admin_sections: readonly ContractSectionName[];
}

/**
 * Per-user projection of a YAML-declared `action`.
 * Carries the rendering inputs needed by `<EntityActions>` / `<EntityRecordActions>`.
 *
 * ONE ENTRY IN EITHER `actions[]` OR `dispatchable_actions[]` — the element type is shared and
 * the RULE is not: `actions[]` is exposed AND granted, `dispatchable_actions[]` is granted.
 * The sentence here used to name the action-surface-resolver's `kind: 'action'` verdict, which no
 * seam at this boundary asks for.
 */
export interface UserVisibleActionTool {
    readonly name: string;
    readonly entity: string;
    readonly verb: PolicyAction;
    readonly description?: string;
    /** `action.<name>` for native, `external.<ns>.<tool>` for external. */
    readonly intent_type: string;
    readonly provenance: 'native' | 'external';
    /**
     * The fields the action declares it writes (`effects.writes`): its whole input, which its
     * form and its MCP tool take (`verbInputFields`), narrowed by the actor's grant. Empty for a
     * `read`, `list` or `delete` action.
     */
    readonly writes: readonly string[];
}

/**
 * Per-user projection of a `TransitionToolDescriptor`. Carries the exact
 * rendering inputs for `/tools`, `/tools/mcp`, and the prompt builder.
 */
export interface UserVisibleTransitionTool {
    readonly entity_name: string;
    readonly field_name: string;
    readonly request_tool_name: string;
    readonly list_pending_tool_name: string;
    readonly target_states: readonly string[];
    /**
     * Per-transition projection. Parallel to `target_states`. Carries
     * `requires_reason` so UI dialogs can mark the textarea required for the
     * matching `(from, to)` transition. Order mirrors YAML declaration order.
     */
    readonly transitions: readonly Transition[];
    /**
     * The transitions of `transitions` THIS actor may take, in the same order. What an update
     * form offers for the field is read from these and the record's current value
     * (`from === current`), never from `transitions`, which is the whole machine a graph draws.
     */
    readonly actor_transitions: readonly ActorTransition[];
    /**
     * The transitions of `transitions` THIS actor may not take but may ASK for: a role they hold writes the field, a role is granted
     * `approve` on the transition, and taking it opens no payment. Such a request is raised through the approval requests and waits
     * for its approver; every other transition is taken directly, or not at all. Disjoint from `actor_transitions`. The floor still
     * judges the request.
     */
    readonly actor_requests: readonly ActorTransition[];
    readonly field_label?: string;
    readonly field_description?: string;
    /** Forward-compat hook; V1 unused. */
    readonly inspect: boolean;
}

// ============================================================================
// TOOL EXECUTION RESULT
// ============================================================================

/**
 * JSON-serializable result returned by tool service facades.
 * mcp-server wraps this in MCP content framing.
 */
export interface ToolExecutionResult {
    readonly success: boolean;
    readonly data?: unknown;
    readonly error?: string;
    /**
     * Structured failure code (mirrors `@zarel-ai/core`'s `ErrorCode`, e.g.
     * `PERMISSION_DENIED` / `NOT_FOUND` / `CONFLICT`). HTTP edges classify the
     * failure on this code instead of substring-matching `error`, which is
     * brittle for typed errors whose message does not contain the legacy
     * keyword. Absent for ad-hoc/codeless failures (REST edges fall back to `error`).
     */
    readonly errorCode?: string;
    /**
     * For a write a rule refused (`errorCode: 'validation_violation'`), the rule's words, which
     * every surface states: the MCP tool result carries them, and the reply states them.
     */
    readonly violation?: RefusalWords;
    /**
     * For an `errorCode` of `CONSTRAINT_VIOLATION`, the DB integrity-constraint
     * kind, so an HTTP transition can split a unique violation (→ 409) from a
     * check/foreign-key/not-null violation (→ 422), matching the thrown-error
     * transition. Present only on a constraint-violation failure.
     */
    readonly constraintKind?: ConstraintKind;
}

// ============================================================================
// FIELD RECORD → FIELD TOOL DEFINITION MAPPING
// ============================================================================

/**
 * Safely parse a compute field value (may be a string or already-parsed object).
 * Returns undefined on malformed JSON instead of throwing.
 */
function parseComputeField(raw: unknown): FieldToolDefinition['compute'] | undefined {
    if (typeof raw === 'string') {
        try {
            return JSON.parse(raw) as FieldToolDefinition['compute'];
        } catch {
            return undefined;
        }
    }
    return raw as FieldToolDefinition['compute'];
}

/**
 * Enumerate the MCP tool names that `EntityToolGenerator` would register
 * for a given `EntityToolDefinition`. Single source of truth for the
 * entity-CRUD naming rule, shared by both the generator (indirectly) and
 * the tenant-catalog collision-detection `superRefine`.
 *
 * Mirrors `EntityToolGenerator.registerEntityTools()` exactly:
 *   - `create_{entity}` when `create` is declared
 *   - `get_{entity}` when `read` is declared
 *   - `list_{entity}` when `list` is declared — NOT from `read`
 *   - `update_{entity}` when `update` is declared
 *   - `delete_{entity}` when `delete` is declared
 *   - `availability_{entity}` when `availability` is declared
 */
export function entityCrudToolNames(entity: EntityToolDefinition): string[] {
    // THE PREFIXES COME FROM THE SHARED VOCABULARY; the five literals that stood here were
    // one of four surviving spellings while a gate claimed the vocabulary was written once.
    //
    // THE PER-VERB BRANCHES STAY, and collapsing them to a filter+map was a mistake worth naming.
    // `lint-retrieval-does-not-confer-discovery` mutates the `list` branch into
    // `has('list') || has('read')` — the forbidden read⇒list synthesis — and a
    // loop makes that defect UNEXPRESSIBLE as a mutation. The semantics were identical either way;
    // what changed was whether the sibling gate could still be put red by the thing it exists to
    // catch. A gate is worth what it can fail on.
    const actionSet = new Set(entity.actions.map((a) => a.action));
    const names: string[] = [];
    if (actionSet.has('create')) names.push(recordToolName(entity.name, 'create'));
    if (actionSet.has('read')) names.push(recordToolName(entity.name, 'read'));
    if (actionSet.has('list')) names.push(recordToolName(entity.name, 'list'));
    if (actionSet.has('update')) names.push(recordToolName(entity.name, 'update'));
    if (actionSet.has('delete')) names.push(recordToolName(entity.name, 'delete'));
    if (actionSet.has('availability')) names.push(recordToolName(entity.name, 'availability'));
    return names;
}

/**
 * The generic `<verb>_<entity>` write, which no action names: what it takes is the verb's whole input.
 * A value someone passes, never an argument left out, so an action's tool that forgot its action
 * cannot read as the generic one (a lesson of an earlier tool-name collision).
 */
export const BARE_VERB: unique symbol = Symbol('bare-verb');

/** What a named action declares it writes (`effects.writes`), by field name: its whole input. */
export interface ActionInput {
    readonly writes: ReadonlyArray<string>;
}

/**
 * WHAT A `create` OR `update` TAKES: every field of the entity but the computed ones, which the
 * system keeps, and — on a create — but the state-machine-governed ones, which a record is born at
 * their initial state and has nothing to choose; on an update a value for one is a
 * transition request, so it stays. Through a named action, only the fields that action declares it
 * writes (`effects.writes`), so `update_client`'s tool and form never offer `status` and a
 * suspension is never recorded as a descriptive edit. The one reading of an action's input, because
 * two surfaces hand it to someone: `mcp-server` builds the action's tool from this, and the Dashboard
 * the action's form. A second reading is how a person and the model would come to be offered
 * different writes under one action's name.
 */
export function verbInputFields<F extends { readonly name: string; readonly compute?: unknown; readonly governed?: unknown }>(
    fields: ReadonlyArray<F>,
    verb: 'create' | 'update',
    action: ActionInput | typeof BARE_VERB,
): F[] {
    const declared = action === BARE_VERB ? undefined : new Set(action.writes);
    return fields.filter((field) => !field.compute
        && (verb === 'update' || field.governed === undefined)
        && (declared === undefined || declared.has(field.name)));
}

/**
 * Map a FieldRecord to a FieldToolDefinition.
 * Omits null/undefined/empty optional fields to reduce JSON payload size.
 *
 * Shared utility used by both contract-to-catalog (tenant-context) and
 * EntityToolGenerator (mcp-server) to ensure consistent field mapping.
 */
// Signature widened to accept a `locale` for projection-time label
// resolution. Callers in `tenant-context/projections` thread the request locale
// (resolved by the API middleware) down to here.
export function mapFieldToToolDefinition(
    field: FieldRecord,
    locale: Locale,
    targetEntityLookup?: (entityName: string) => DisplayFieldEntity | undefined,
    /** Why a list may not name it, from the projection that asked the authority; absent when it may. */
    notQueryable?: string,
    /** What the contract declares for the model's sight of it, from the projection that asked the authority; absent or `visible` when the model may see it. */
    modelVisibility?: ModelVisibility,
): FieldToolDefinition {
    const compute = field.compute != null ? parseComputeField(field.compute) : undefined;
    const { label, description } = resolveLocaleLabel(field.i18n, locale, field.name);
    const values = resolveLocaleValues(field.i18n, locale, field.options);

    // For a reference field, project the effective display field of
    // the target entity so clients can label/search references by it. Resolved
    // from the SINGLE source (`resolveReferenceDisplayField`); omitted when the
    // caller supplies no lookup or the target/display field is unresolvable.
    const target = field.references != null ? targetEntityLookup?.(field.references) : undefined;
    const displayField = target != null
        ? (resolveReferenceDisplayField(field, target) ?? undefined)
        : undefined;

    return {
        name: field.name,
        type: field.field_type,
        required: field.is_required,
        label,
        ...(description && { description }),
        ...(field.config != null && { config: field.config }),
        ...(field.options != null && { options: field.options }),
        ...(values !== undefined && { values }),
        ...(field.default_value !== null && field.default_value !== undefined && { default: field.default_value }),
        ...(field.references != null && { references: field.references }),
        ...(displayField !== undefined && { display_field: displayField }),
        ...(field.constraints != null && { constraints: field.constraints }),
        ...(compute !== undefined && { compute }),
        ...(field.binding != null && { binding: field.binding }),
        ...((field.is_personal === true || isPersonNameField(field.entity_name, field.name)) && { personal: true as const }),
        ...(notQueryable !== undefined && { not_queryable: notQueryable }),
        ...(modelVisibility !== undefined && modelVisibility !== 'visible' && { model_hidden: modelVisibility }),
        ...((field.transitions?.length ?? 0) > 0 && { governed: { initial: initialStateOf(field.default_value) } }),
    };
}
