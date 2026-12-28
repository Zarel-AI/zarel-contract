// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Entity management domain types
 *
 * Types for entity definitions, fields, policies, and versions.
 */

import { hasKey, ownValue, type CalendarPeriod } from '@zarel-ai/core';
import type { Opens, PaymentBlockKey } from '../../parser/payment-transition-schemas.js';
import type { Producer } from '../provenance/producer-rule.js';

/** The producer a composed child declaration may name: only the loader's derivation marks one. */
export type DerivedProducer = Extract<Producer, 'derived'>;
import type { ApprovedBy } from '../../parser/approval-schemas.js';

export type { ApprovedBy };
import type { ModelVisibility } from '../model-visibility.js';
import type { FieldTypeName } from '../../field-types/index.js';
import { parseTransitionRef } from '../../parser/transition-ref-schema.js';
import { PolicyAction } from './permission.js';
import type { StoredRecordConditions } from './authorization-conditions.js';
import type { LocalizedContent } from './localized-content.js';
import type { FieldBinding } from './binding.js';
import type { SortSpec } from './record.js';

// ============================================================================
// FIELD TYPES
// ============================================================================

// Derived from the single field-type registry vocabulary — NOT re-enumerated.
// Adding a type = add one row in field-types/vocabulary.ts + its module (gated by lint-field-type-dispatch).
export type FieldType = FieldTypeName;

export type FieldConfig = Readonly<Record<string, unknown>>;

export type ComputeStrategy = 'write' | 'read';

export interface ComputeBlock {
    readonly expression: string;
    readonly strategy: ComputeStrategy;
    readonly cache: boolean;
}

// ============================================================================
// ENTITY DOMAIN TYPES
// ============================================================================

/** A state's lifetime read from the record: the number in `field` when it entered the state, in `unit`s. */
export interface TransitionLifetimeField {
    /** The block names its kind, on the wire and as authored. */
    readonly kind: 'field';
    readonly field: string;
    /** A fixed-length ISO-8601 span (`PT1M`): what one counted unit lasts. */
    readonly unit: string;
}

/** A state's lifetime as a fixed span, written as a block like its sibling: `after: { kind: 'span', span: P1D }`. */
export interface TransitionLifetimeSpan {
    readonly kind: 'span';
    /** A fixed-length ISO-8601 span (`P1D`). */
    readonly span: string;
}

/** A state's lifetime: a span, or the number a record carries (`TransitionLifetimeField`). */
export type TransitionLifetime = TransitionLifetimeSpan | TransitionLifetimeField;

export interface StateTransition {
    readonly from: string;
    readonly to: string;
    /** The named action this transition IS (its entity, verb, state field and from-states are the transition's own). */
    readonly as?: string;
    /** The ONLY other fields that may change on a write taking this transition; absent, the state field alone. */
    readonly writes?: ReadonlyArray<string>;
    /** Force non-empty reason on this transition. */
    readonly requires_reason?: boolean;
    /** The state's lifetime: a signed-less fixed-length ISO-8601 span after which the system takes this transition. */
    readonly after?: TransitionLifetime;
    /** Entering this transition's `to` (its waiting state) opens an operation of an installed capability; its `outcomes` lead out of it. */
    readonly opens?: Opens;
    /**
     * The kind of payment this transition opens, the kind of the operation `opens` names, present exactly when `opens`
     * is. DERIVED by the loader (`derive-declarations.ts`) and stored nowhere: the COMPOSED shape only, so the YAML parser
     * never produces it and no export writes it.
     */
    readonly payment_kind?: PaymentBlockKey;
    /**
     * `derived` for a transition the loader composes from another declaration (an `opens`' outcomes), which no row holds
     * and no document writes; absent, the transition is its field's. Read only through the producer rule.
     */
    readonly producer?: DerivedProducer;
    /**
     * Transition semantics (`transition` / <entity> / `<field>__<from>__<to>` in
     * contract."semantics/labels"), hydrated by the tenant-contract loader — the
     * LOADED shape only; the YAML parser never produces it (a contract keeps
     * label/description in the `.i18n.<locale>.yaml` sibling), exactly like
     * `FieldRecord.i18n`. The transition's `description` is its confirm prompt: a transition
     * already has a name, so no separate `message` key. See StateTransitionSchema.
     */
    readonly i18n?: LocalizedContent;
}

export interface FieldRecord {
    readonly tenant_name: string;
    readonly entity_name: string;
    readonly name: string;
    readonly field_type: FieldType;
    // i18n replaces label/description (also carries enum value labels under
    // i18n.<locale>.values and state labels under i18n.<locale>.states).
    readonly i18n: LocalizedContent;
    readonly is_required: boolean;
    readonly default_value?: unknown;
    readonly config?: FieldConfig;
    readonly options?: string[];
    readonly references?: string; // Target entity name for reference/reference[] types
    readonly display_field?: string; // Per-reference override — field of the referenced entity to display
    readonly constraints?: Record<string, unknown>; // Closed, type-aware value conformance (snake_case keys; `unique` absorbs the former is_unique flag)
    readonly compute?: ComputeBlock;
    readonly transitions?: ReadonlyArray<StateTransition>; // Field-level state transitions (any field type)
    readonly binding?: FieldBinding; // Field-level parameter binding to authoritative sources
    /** ADR-0153 D1: the value is sealed under its data subject's key, never stored in `data`. Absent is `false`. */
    readonly is_personal?: boolean;
    /** What the model may see of it, as declared. Absent is derived (`modelVisibilityOf`). */
    readonly model_visibility?: ModelVisibility;
    /**
     * Opened only by a grant the contributing capability declares whose `fields` names it: `{ kind: all }` does not open
     * it, nor any tenant grant, which publish refuses to name it (authorization §4). A create that sets it under no such
     * grant is refused. Only a capability's contributed declaration states it (a channel binding's verification); a
     * tenant's document has no spelling for it. Absent is `false`.
     */
    readonly opened_by_name?: true;
    readonly position: number;
    readonly is_active: boolean;
    readonly created_at: Date;
    readonly updated_at: Date;
}

export interface PolicyRecord {
    readonly tenant_name: string;
    readonly entity_name: string;
    readonly role: string;
    /** `approve` is a record grant like any other and rides the same rows, though it is no operation of `POLICY_ACTIONS`. */
    readonly action: PolicyAction | 'approve';
    readonly fields?: string[];
    readonly conditions?: StoredRecordConditions;
    /** An `update` grant's transitions, `<field>.<from>-><to>`; absent = every transition. */
    readonly transitions?: string[];
    /** An `approve` grant's checks, by name; undefined = every check. */
    readonly checks?: string[];
    /** `derived` for a grant the loader composes (an `opens`' outcome role's), which no row holds; absent, a stored grant. */
    readonly producer?: DerivedProducer;
    // Locale-aware policy description (no label — policy keyed by role+action)
    readonly i18n: LocalizedContent;
    readonly is_active: boolean;
    readonly created_at: Date;
    readonly updated_at: Date;
}

export interface EntityRecord {
    readonly tenant_name: string;
    readonly name: string;
    // i18n replaces label/description
    readonly i18n: LocalizedContent;
    readonly display_field?: string; // Entity primary label field (defaults to first `unique` field)
    readonly is_active: boolean;
    readonly created_at: Date;
    readonly updated_at: Date;
}

/**
 * Entity-level write-time verdict (entity `checks` block — renamed
 * from `validations`, mechanism unchanged). One rule form: a single boolean
 * `expression` over the incoming record and its referenced records. Distinct
 * from field `binding` and field value conformance (`constraints`).
 */
export type Check = ExpressionCheck | LimitCheck | ExclusiveCheck;

export type CheckVerb = 'create' | 'update' | 'delete';

/** Fires on a stored record's move between two states of ONE governed field: `transition` is `<field>.<from>-><to>`. */
export interface CheckTransitionTrigger { readonly transition: string }

/** Fires on an update that changes one of these fields. */
export interface CheckUpdateTrigger { readonly update: readonly string[] }

/** What fires a check: a verb, a transition, or an update of named fields. */
export type CheckTrigger = CheckVerb | CheckTransitionTrigger | CheckUpdateTrigger;

/** A trigger a window limit or an exclusion may carry: those never run on a delete. */
export type LimitCheckTrigger = Exclude<CheckTrigger, 'delete'>;

/**
 * The verbs a check's triggers run on. A transition and a field update are both UPDATES of a stored record, so
 * this is the one place that says so: a reader asking "does this check run on <verb>" calls it and never
 * compares a trigger to a verb string itself.
 */
export function checkVerbsOf(on: ReadonlyArray<CheckTrigger>): ReadonlyArray<CheckVerb> {
    const verbs = new Set<CheckVerb>();
    for (const trigger of on) verbs.add(typeof trigger === 'string' ? trigger : 'update');
    return [...verbs];
}

/** The stored record and the written values of an UPDATE, as a check's triggers read them. */
export interface WriteChange {
    /** The fields of the entity: only one that declares `transitions` governs a transition. */
    readonly fields: ReadonlyArray<{ readonly name: string; readonly transitions?: ReadonlyArray<unknown> }>;
    readonly prior?: Readonly<Record<string, unknown>>;
    readonly written: Readonly<Record<string, unknown>>;
}

const sameValue = (a: unknown, b: unknown): boolean =>
    Object.is(a, b) || (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null && JSON.stringify(a) === JSON.stringify(b));

/**
 * Whether a check's triggers fire on a write of `verb` — the ONE targeting resolver, called by the write
 * floor, the dry run and the state machine, so no reader compares a trigger to a verb itself. A verb trigger
 * fires on that verb; a `{ transition: '<field>.<from>-><to>' }` fires on an update that moves THAT field from `from` to
 * `to`, never another field that declares the same pair; an `{ update: [field, …] }` fires on an update that changes one of those fields. An UPDATE without
 * `change` (a caller that holds neither the stored record nor the written values) fires only on a verb trigger
 * and refuses to guess for the other two: those callers pass a change.
 */
export function checkFires(on: ReadonlyArray<CheckTrigger>, verb: CheckVerb, change?: WriteChange): boolean {
    return on.some((trigger) => {
        if (typeof trigger === 'string') return trigger === verb;
        if (verb !== 'update' || change === undefined) return false;
        if ('update' in trigger) {
            return trigger.update.some((field) => hasKey(change.written, field) && !sameValue(change.prior === undefined ? undefined : ownValue(change.prior, field), ownValue(change.written, field)));
        }
        const ref = parseTransitionRef(trigger.transition);
        if (ref === undefined) return false;
        return change.fields.some((field) => {
            if (field.name !== ref.field || (field.transitions?.length ?? 0) === 0 || !hasKey(change.written, field.name)) return false;
            return (change.prior === undefined ? undefined : ownValue(change.prior, field.name)) === ref.from && ownValue(change.written, field.name) === ref.to;
        });
    });
}

/** One value a refused check renders beside its message: a `label` and the `expression` that computes it. */
export interface CheckDetail {
    readonly label: string;
    readonly expression: string;
}

/** A check that fires when its `expression` is true. */
export interface ExpressionCheck {
    readonly name: string;
    readonly on: ReadonlyArray<CheckTrigger>;
    readonly expression: string;
    /** The go-ahead: `nobody` (default, refused), `actor` (the person acting confirms) or `others` (`approvers` distinct people sign). */
    readonly approved_by?: ApprovedBy;
    readonly approvers?: number;
    readonly approval_timeout_seconds?: number;
    readonly approval_reminder_seconds?: number;
    readonly message: string; // i18n key
    readonly details?: ReadonlyArray<CheckDetail>;
    readonly limit?: never;
    readonly exclusive?: never;
    /** `derived` for a check the loader composes (a list's consent to a removal), which no row holds; absent, the entity's. */
    readonly producer?: DerivedProducer;
}

/**
 * A WINDOW LIMIT: the records of this entity whose `over` reference names the same record,
 * created within `window` before now, aggregate (`count()` or `sum(<field>)`, kept by `where`) to at
 * most `max`; a write taking it past `max` is refused. Only ever `deny`, never on `delete`.
 */
export interface LimitCheck {
    readonly name: string;
    readonly on: ReadonlyArray<LimitCheckTrigger>;
    /** A limit only denies: it asks nobody, so it declares neither block. */
    readonly confirmation?: never;
    readonly approval?: never;
    readonly approved_by?: never;
    readonly approvers?: never;
    readonly approval_timeout_seconds?: never;
    readonly approval_reminder_seconds?: never;
    readonly limit: WindowLimit;
    readonly exclusive?: never;
    readonly message: string; // i18n key
    readonly details?: ReadonlyArray<CheckDetail>;
    readonly expression?: never;
    /** Only an expression check is ever derived. */
    readonly producer?: never;
}

/**
 * AN EXCLUSION: no two live records of this entity whose `over` reference names the same
 * record, and that `where` keeps, may hold overlapping `[from, to)` intervals. Only ever a deny,
 * never on `delete`.
 */
export interface ExclusiveCheck {
    readonly name: string;
    readonly on: ReadonlyArray<LimitCheckTrigger>;
    readonly confirmation?: never;
    readonly approval?: never;
    readonly approved_by?: never;
    readonly approvers?: never;
    readonly approval_timeout_seconds?: never;
    readonly approval_reminder_seconds?: never;
    readonly limit?: never;
    readonly exclusive: Exclusion;
    readonly message: string; // i18n key
    readonly details?: ReadonlyArray<CheckDetail>;
    readonly expression?: never;
    /** Only an expression check is ever derived. */
    readonly producer?: never;
}

export interface WindowLimit {
    /** The `reference` field the window is keyed on: the record a write locks. */
    readonly over: string;
    /** `count()` or `sum(<field>)` — `parseLimitAggregate` reads it. */
    readonly aggregate: string;
    /** A condition each counted record must hold. */
    readonly where?: string;
    /** A fixed-length ISO-8601 span ending now — `fixedSpanMs` reads it. Exactly one of `window` and `calendar`. */
    readonly window?: string;
    /** The tenant's current calendar `day`, ISO `week` (from Monday) or `month`, counted since its start. */
    readonly calendar?: CalendarPeriod;
    /** A number, or an expression over the written record. */
    readonly max: string;
}

export interface Exclusion {
    /** The `reference` field naming the resource: the record a write locks. */
    readonly over: string;
    /** The stored `datetime` field the interval starts at. */
    readonly from: string;
    /** A stored `datetime` field, or `<datetime field> + <duration field>` — `parseExclusiveEnd` reads it. */
    readonly to: string;
    /** A condition a record must hold to occupy the resource. */
    readonly where?: string;
    /** The hours the interval must lie within, and the one declaration the availability read derives its free times from. */
    readonly within?: ExclusionHours;
}

/**
 * THE HOURS AN EXCLUSION'S INTERVAL MUST LIE WITHIN: `entity` holds one row per stretch of opening
 * time, `match` says which rows are this resource's on this day, and each row opens at its `from` field and
 * closes at its `to` field (`time` fields, wall-clock in the tenant's timezone). A write whose interval is
 * not inside one such row is refused under the exclusion's own lock, and the availability read offers only
 * what lies inside them.
 */
export interface ExclusionHoursMatch {
    /** A field of the hours entity. */
    readonly field: string;
    /** What it equals: the exclusion's `over` field, or `weekday(<the exclusion's from field>)`. */
    readonly is: string;
}

export interface ExclusionHours {
    /** The entity of the hours rows. */
    readonly entity: string;
    /**
     * Which rows apply: each entry says a field of `entity` is the exclusion's `over` field (the hours row
     * names the same resource) or `weekday(<the exclusion's from field>)` (the row is that day's,
     * 1 = Monday … 7 = Sunday). One of them is `over`.
     */
    readonly match: ReadonlyArray<ExclusionHoursMatch>;
    /** The `time` field of the hours entity a stretch opens at. */
    readonly from: string;
    /** The `time` field of the hours entity a stretch closes at. */
    readonly to: string;
}

/** Whether `check` is an exclusion. */
export function isExclusiveCheck(check: Check): check is ExclusiveCheck {
    return check.exclusive !== undefined;
}

/** An exclusion that declares the hours its interval lies within. */
export type HoursExclusion = Exclusion & { readonly within: ExclusionHours };

/**
 * The exclusion of an entity its free times are derived from: the one that declares `within` (publish
 * admits at most one). `undefined` when it declares none, and the entity then has no availability read.
 */
export function hoursExclusionIn(checks: ReadonlyArray<Check> | undefined): HoursExclusion | undefined {
    for (const check of checks ?? []) {
        if (isExclusiveCheck(check) && check.exclusive.within !== undefined) return { ...check.exclusive, within: check.exclusive.within };
    }
    return undefined;
}

/** Whether `check` is a window limit. */
export function isLimitCheck(check: Check): check is LimitCheck {
    return check.limit !== undefined;
}

/** ADR-0152 D6: the field holding the external system's key, and the one CloudEvents `source` the entity admits. */
export interface EntitySync {
    readonly key: string;
    readonly source: string;
}

/**
 * Who writes an entity's records (spec 20261216-200929-contract-provenance, FR-008): exactly one writer.
 *
 *  - `grants`: the governed write path, by the tenant's grants. The default.
 *  - `data_file`: the restore of the tenant's data file, which writes each row to what the file states; no role holds a
 *    write grant on it.
 *  - `sync`: the sync door, mirroring the external system its `sync` names (ADR-0152 D6).
 *  - `capability`: the capability that contributes the entity. Stated only by its bundle, never by a tenant's document.
 *
 * Held by the database at every write of a record (`runtime.za_record_door()`), and at every write grant.
 */
export const RECORD_WRITERS = ['grants', 'data_file', 'sync', 'capability'] as const;
export type RecordWriter = typeof RECORD_WRITERS[number];

/** `entities[].records`: who writes the records, whether there is at most one, and what a mirror mirrors. */
export interface EntityRecords {
    /** Absent: `grants`. */
    readonly writer?: RecordWriter;
    /** At most one live record, refused by the database whoever writes. Absent: `false`. */
    readonly single?: boolean;
    /** ADR-0152 D6: stated exactly when `writer` is `sync`. */
    readonly sync?: EntitySync;
}

/** What the record-writer readers read of a declaration, whichever shape carries it. */
export interface DeclaresRecords {
    readonly records?: EntityRecords | null | undefined;
}

/** The one writer of an entity's records: the one reader of `records.writer`, so its default is spelled once. */
export function recordWriterOf(entity: DeclaresRecords): RecordWriter {
    return entity.records?.writer ?? 'grants';
}

/** Whether the entity holds at most one live record (FR-009). */
export function isSingleRecordEntity(entity: DeclaresRecords): boolean {
    return entity.records?.single === true;
}

/** What a mirror mirrors (ADR-0152 D6), or `undefined` for an entity the sync door does not write. */
export function syncOf(entity: DeclaresRecords): EntitySync | undefined {
    return recordWriterOf(entity) === 'sync' ? entity.records?.sync : undefined;
}

/**
 * The `records` block a declaration carries, stated only where it says something: `undefined` for the default writer of
 * many records, so a declaration that states nothing round-trips as nothing.
 */
export function recordsBlockOf(writer: RecordWriter, single: boolean, sync: EntitySync | undefined): EntityRecords | undefined {
    if (writer === 'grants' && !single) return undefined;
    return {
        writer,
        ...(single ? { single: true } : {}),
        ...(sync !== undefined ? { sync } : {}),
    };
}

export interface EntityWithDetails {
    readonly tenant_name: string;
    readonly name: string;
    // i18n replaces label/description
    readonly i18n: LocalizedContent;
    readonly display_field?: string; // Entity primary label field (defaults to first `unique` field)
    readonly is_active: boolean;
    readonly created_at: Date;
    readonly updated_at: Date;
    fields: FieldRecord[];
    readonly policies: PolicyRecord[];
    readonly checks?: ReadonlyArray<Check>; // Entity-level write-time cross-field/cross-record verdicts
    readonly default_sort?: ReadonlyArray<SortSpec>; // List order when the caller names none
    readonly data_subject?: boolean; // ADR-0153 D2: this entity's records are data subjects
    readonly subject_field?: string; // ADR-0153 D2: the required reference binding a record to its data subject
    readonly records?: EntityRecords; // Who writes its records, and whether it holds one (FR-008, FR-009)
}

export interface EntityListItemField {
    readonly name: string;
    readonly type: string;
    readonly required: boolean;
    readonly config?: FieldConfig;
    readonly options?: string[];
}

export interface EntityListItem {
    readonly tenant_name: string;
    readonly name: string;
    // i18n replaces label/description
    readonly i18n: LocalizedContent;
    readonly fields?: EntityListItemField[];
}

// ============================================================================
// INPUT TYPES
// ============================================================================

export interface CreateEntityInput {
    readonly tenant_name: string;
    readonly name: string;
    readonly i18n?: LocalizedContent;
    readonly display_field?: string; // Entity primary label field
    readonly is_active?: boolean;
    readonly checks?: ReadonlyArray<Check>; // Entity-level write-time cross-field/cross-record verdicts
    readonly default_sort?: ReadonlyArray<SortSpec>; // List order when the caller names none
    readonly data_subject?: boolean; // ADR-0153 D2
    readonly subject_field?: string; // ADR-0153 D2
    readonly records?: EntityRecords; // FR-008, FR-009
}

export interface UpdateEntityInput {
    readonly i18n?: LocalizedContent;
    readonly is_active?: boolean;
    readonly display_field?: string | null; // null clears
    readonly checks?: ReadonlyArray<Check> | null; // null clears
    readonly default_sort?: ReadonlyArray<SortSpec> | null; // null clears (back to created_at desc)
    readonly data_subject?: boolean; // ADR-0153 D2
    readonly subject_field?: string | null; // ADR-0153 D2 (null clears)
    readonly records?: EntityRecords | null; // FR-008, FR-009: declarative, the whole block (null: grants, many)
}

export interface CreateFieldInput {
    readonly tenant_name: string;
    readonly entity_name: string;
    readonly name: string;
    readonly field_type: FieldType;
    readonly i18n?: LocalizedContent;
    readonly is_required?: boolean;
    readonly default_value?: unknown;
    readonly config?: FieldConfig;
    readonly options?: string[];
    readonly references?: string; // Target entity name for reference/reference[] types
    readonly display_field?: string; // Per-reference display override
    readonly constraints?: Record<string, unknown>; // Closed, type-aware value conformance
    readonly compute?: ComputeBlock;
    readonly transitions?: ReadonlyArray<StateTransition>; // Field-level state transitions
    readonly binding?: FieldBinding; // Field-level parameter binding
    readonly is_personal?: boolean; // ADR-0153 D1
    readonly model_visibility?: ModelVisibility;
    readonly position?: number;
    readonly is_active?: boolean;
}

/**
 * `undefined` is "leave it alone" and `null` is "clear it" — `EntityRepository.updateField` writes
 * each column under `if (input.<key> !== undefined)`, so the two are not interchangeable. Every
 * nullable column a re-import can DROP from its document therefore admits `null` here: a document
 * says something by not saying it, and a caller that can only spell "absent" cannot express a
 * removal at all. `constraints`, `config` and `options` gained `| null` for that reason; a publish
 * deleting the `constraints:` block could not remove `unique: true`, so the column survived, the
 * reflection trigger saw no change, and duplicate writes went on being refused against a constraint
 * the contract no longer declares — while the API answered 2xx and bumped `contract_version`.
 * `default_value` is `unknown`, which already admits it.
 */
export interface UpdateFieldInput {
    readonly i18n?: LocalizedContent;
    readonly is_required?: boolean;
    readonly default_value?: unknown;
    readonly config?: FieldConfig | null; // null clears
    readonly options?: string[] | null;   // null clears
    readonly references?: string | null;   // null clears (the column is nullable; a PUT must be able to drop the target)
    readonly display_field?: string | null; // null clears
    readonly constraints?: Record<string, unknown> | null; // null clears
    readonly compute?: ComputeBlock | null;
    readonly transitions?: ReadonlyArray<StateTransition>;
    readonly binding?: FieldBinding | null; // null clears the binding on update
    readonly is_personal?: boolean; // ADR-0153 D1
    readonly model_visibility?: ModelVisibility | null; // null clears, back to the default
    readonly position?: number;
}

export interface CreatePolicyInput {
    readonly tenant_name: string;
    readonly entity_name: string;
    readonly role: string;
    readonly action: PolicyAction;
    readonly fields?: string[];
    readonly conditions?: StoredRecordConditions;
}
