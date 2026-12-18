// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';

import { ValidationError, CALENDAR_PERIODS, STRICT_FIXED_SPAN_RE, fixedSpanMs, ownValue } from '@zarel-ai/core';
import { MODEL_DECLARATIONS } from '../domain/model-visibility.js';

import { FIELD_TYPE_NAMES, assemble, declarationValidators, meta } from '../field-types/index.js';
import type { FieldTypeName } from '../field-types/index.js';
import { FieldConstraintsSchema } from '../field-types/constraint-schemas.js';
import { RESERVED_INTENT_NAMESPACES } from '../schemas/intent.js';
import { SUPPORTED_BINDING_SOURCES, type FieldBinding } from '../domain/types/binding.js';
import { checkVerbsOf, RECORD_WRITERS } from '../domain/types/schema.js';
import type { Check, CheckTransitionTrigger, CheckVerb, CheckTrigger, CheckUpdateTrigger, ExclusionHoursMatch, LimitCheckTrigger } from '../domain/types/schema.js';
import { uniqueNames } from '../schemas/unique-names.js';
import { TransitionRefSchema } from './transition-ref-schema.js';
import { EntityNameSchema, FieldNameSchema, SlugSchema } from './common.js';
import { BUILT_IN_ROLE_NAMES, RoleNameSchema } from './reserved-roles.js';
import { GO_AHEAD_FIELDS, goAheadIssues } from './approval-schemas.js';
import type { GoAhead } from './approval-schemas.js';
import { StateTransitionSchema, StateTransitionObjectSchema } from './transition-schemas.js';

// Basic Zod Schema for the System Contract
export const ComputeBlockSchema = z.object({
    expression: z.string().min(1),
    strategy: z.enum(['write', 'read']).default('write'),
    cache: z.boolean().default(true),
});

// ============================================================================
// FIELD BINDING SCHEMA (parameter binding to authoritative sources)
// ============================================================================
// Exactly three forms; each arm `.strict()` so unknown keys fail parse and a
// block mixing forms (e.g. both `assert` and `bind`) matches none. There is no
// `mode` discriminator — the KEY discriminates the form:
//   `{ bind: <source> }` / `{ assert: <rule> }` / `{ immutable_after_set: true }`.
// `source` membership and `rule` parseability are additionally enforced at every
// persistence seam by `assertSupportedBinding` (the belt).
// The block NAMES its kind (`kind: bind | assert | immutable`); the parsed form stays the
// stored one (`{ bind }` / `{ assert }` / `{ immutable_after_set }`), which `binding-evaluator` and the
// `binding` columns read, so the schema transforms to it and the serializer's `bindingAsWritten` writes it back.
export const BindKindSchema = z.object({ kind: z.literal('bind'), from: z.enum(SUPPORTED_BINDING_SOURCES) }).strict();
export const AssertKindSchema = z.object({ kind: z.literal('assert'), rule: z.string().min(1) }).strict();
export const FieldBindingSchema = z.discriminatedUnion('kind', [
    BindKindSchema,
    AssertKindSchema,
    z.object({ kind: z.literal('immutable') }).strict(),
]).transform((b): FieldBinding => (b.kind === 'bind' ? { bind: b.from } : b.kind === 'assert' ? { assert: b.rule } : { immutable_after_set: true }));

// FIELD TRANSITION SCHEMAS live in the leaf module
// `transition-schemas.ts` so the management intent payload can consume the SAME
// value instead of mirroring it (this file already imports `schemas/intent.js`,
// so a definition here could not be shared without a cycle). Re-exported to keep
// the parser's public surface unchanged.
export { StateTransitionSchema, StateTransitionObjectSchema };

// `label` and `description` are semantically owned by
// the per-locale `.i18n.<locale>.yaml` sibling files. The structural
// schemas are `.strict()` so inline `label` / `description` keys fail
// parse at the entity/field boundary.
// ============================================================================
// FIELD CONSTRAINTS SCHEMA (`constraints`, closed + type-aware)
// ============================================================================
// Declarative single-value conformance, named by effect. Each field `type`
// admits ONLY its valid keys: the per-type object is `.strict()`, so an unknown
// key (`min_lengthh`) OR a key not valid for the type (`pattern` on `number`)
// fails parse — no silent drop (it kills the old `additionalProperties`
// open bag). `unique` (absorbing the former `is_unique` flag) is a value
// predicate available on every type. `required` stays a field-level flag (it is
// presence/cardinality, not value form). Keys are snake_case (repo house style).
//
// Extensibility: adding a new field type = add one `CONSTRAINTS_BY_TYPE` entry;
// no rewrite (the sibling `duration` feature adds its entry here).
//
// Composition operators (`all_of`/`any_of`/`one_of`/`not`, snake_case per house
// style) are admitted on every type and nest recursively — their sub-schemas are
// the SAME closed per-type value constraints, so a typo inside a composition
// branch is rejected too.
//
// `unique` is deliberately a TOP-LEVEL-ONLY predicate: uniqueness is enforced by
// reading `constraints.unique` at the top level (the DB reflection trigger +
// the app-level pre-check), so a `unique` nested inside a composition branch would
// be a silent no-op. The nested schema omits `unique`, so such a mis-authoring is
// rejected at publish (fail-loud) rather than silently ignored.
// The closed per-type constraint schemas + builders now live in L0 `field-types/
// constraint-schemas.ts` so each type module's `Constrainable.constraintSchema()`
// owns them; imported here for `CONSTRAINTS_BY_TYPE` + `FieldSchema.constraints`.

// Each field type's closed `constraints` schema — ASSEMBLED from the type modules,
// not a hand-authored table: `CONSTRAINTS_BY_TYPE[type]` IS `get(type).Constrainable.constraintSchema()`.
// Adding a type populates this by adding its module; exhaustiveness is the registry's compile-time
// module-coverage check, so a missing type is a build error at its source.
const CONSTRAINTS_BY_TYPE: Record<FieldTypeName, z.ZodTypeAny> = assemble(m => m.Constrainable.constraintSchema());

/**
 * Seam guard (mirrors `assertSupportedBinding`): throw `ValidationError`
 * when a field's `constraints` block is not valid for its type — an unknown key
 * (`min_lengthh`), a key not valid for the type (`pattern` on a `number`), or a
 * legacy `unique` nested inside a composition branch. The YAML publish path is
 * guarded by the `superRefine` on `FieldSchema`; this is the SAME closed schema
 * applied at the DIRECT field-mutation persistence seam (data-access
 * create/update field), so a typo is rejected on every path — never silently
 * stored.
 */
export function assertSupportedConstraints(
    fieldType: string,
    constraints: Readonly<Record<string, unknown>> | null | undefined,
    where?: string,
): void {
    if (!constraints || Object.keys(constraints).length === 0) return;
    const prefix = where ? `${where}: ` : '';
    // Narrow to a uniform ZodTypeAny for the lookup; a runtime `fieldType` outside the vocabulary still
    // yields `undefined` → the loud error below (structural exhaustiveness covers the compile side).
    const schema: z.ZodTypeAny = CONSTRAINTS_BY_TYPE[fieldType as FieldTypeName];
    if (!schema) {
        throw new ValidationError([`${prefix}no constraint schema is registered for field type '${fieldType}'`]);
    }
    const result = schema.safeParse(constraints);
    if (!result.success) {
        throw new ValidationError(result.error.issues.map(
            i => `${prefix}invalid constraints${i.path.length ? ` (at ${i.path.join('.')})` : ''}: ${i.message}`,
        ));
    }
}

/**
 * Entity field types. Consumed by the
 * registry-exhaustiveness gates: every field-type dispatch site MUST cover
 * this set.
 *
 * Derived from the single field-type registry (`FIELD_TYPE_NAMES`) — NOT
 * re-enumerated. Adding a type = add one row in field-types/vocabulary.ts + its module; every
 * dispatch site still fails loud until it registers the new type.
 */
export const ENTITY_FIELD_TYPES = FIELD_TYPE_NAMES;


const FIELD_SHAPE = {
    name: FieldNameSchema,
    type: z.enum(FIELD_TYPE_NAMES),
    required: z.boolean().optional().default(false),
    options: z.array(z.string()).optional(), // For enum / enum[] — the AUTHORED vocabulary
    // The DERIVED vocabulary: `<entity>.fields`. Mutually exclusive with `options` (enforced by
    // `enum[]`'s DeclarationValidatable); resolved to real members at import, never persisted
    // itself. See parser/resolve-field-options.ts for why this is not an entity `check`.
    options_from: z.string().optional(),
    default: z.any().optional(),
    references: EntityNameSchema.optional(), // Target entity name for reference/reference[] types
    display_field: FieldNameSchema.optional(), // Per-reference override — which field of the referenced entity to display
    constraints: FieldConstraintsSchema.optional(), // Closed, type-aware value conformance (type-linkage enforced in the superRefine below)
    compute: ComputeBlockSchema.optional(),
    config: z.record(z.string(), z.any()).optional(),
    transitions: z.array(StateTransitionSchema).default([]), // Field-level state transitions, on a field whose values are strings (refined below)
    binding: FieldBindingSchema.optional(), // Parameter binding to authoritative sources
    // ADR-0153 D1: the value is sealed under its data subject's key, outside `data`, and read only by the
    // application. No schema default: absent is not personal, and the stored declaration is what the author
    // wrote. What a `personal` field may not also be is `personalDataViolations`'s, over the contract.
    personal: z.boolean().optional(),
    // What the model may see of this field, stored or computed. No schema default for the same
    // reason: `derived` is the default and is written as such (`modelVisibilityOf`).
    model: z.enum(MODEL_DECLARATIONS).default('derived'),
};

/** Every property a field declaration accepts: the export must answer for each (`EntitySerializer`'s field writer is typed over this). */
export type FieldProperty = keyof typeof FIELD_SHAPE;

type FieldOutput = Omit<z.output<z.ZodObject<typeof FIELD_SHAPE>>, 'model' | 'transitions'> & { model?: z.output<typeof FIELD_SHAPE.model> | undefined; transitions?: z.output<typeof FIELD_SHAPE.transitions> | undefined };

/**
 * Every rule a field declaration obeys, applied to a closed object whose shape is the field's. ONE chain,
 * two callers: `FieldSchema` (an entity's field) and `ValueDeclarationSchema` (a flow schema's field or a
 * trigger input), so the rules are never restated and the two cannot drift.
 */
function refineFieldDeclaration<S extends z.ZodType<FieldOutput>>(base: S): S {
    return base.superRefine((field, ctx) => {
    // A state moves in front of the model (its transitions, a request's `current_state`), so a
    // field holding one cannot be kept from it.
        if ((field.transitions?.length ?? 0) > 0 && field.model !== undefined && field.model !== 'derived' && field.model !== 'visible') {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                message: `Field '${field.name}' holds a state: its transitions are told to the model, so it cannot be \`model: ${field.model}\``,
                path: ['model'],
            });
        }
        // A transition's endpoints are state names, which are slugs (`StateTransitionSchema`), so only a
        // field whose values are plain strings can ever hold one. A number, a boolean or a structured
        // value never matches a slug, and neither does a temporal string (`2024-01-01`, `09:00`, `P1D`):
        // its transitions could never be traversed, and were once refused only as a pattern error naming
        // no type. Read from the field type's metadata, never its name. An EMPTY list declares
        // nothing, and is what an editor sends for a field with no transitions.
        if (field.transitions === undefined || field.transitions.length === 0) return;
        // A transition IS its `name`, the one reference to it everywhere (grants, checks, the semantic plane), so
        // a name declared twice on one field would leave a reference choosing between two moves.
        const seen = new Set<string>();
        field.transitions.forEach((t, i) => {
            if (seen.has(t.name)) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: `duplicate transition "${t.name}" on field '${field.name}'`, path: ['transitions', i, 'name'] });
            }
            seen.add(t.name);
        });
        const { backing, temporal } = meta(field.type);
        if (backing === 'string' && temporal === null) return;
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `a ${field.type} field cannot declare transitions: a transition's states are slugs, which a ${field.type} value never is — store the states as slugs, in an enum field`,
            path: ['transitions'],
        });
    }).refine(
        (field) => {
            if (['reference', 'reference[]'].includes(field.type)) {
                return !!field.references;
            }
            return true;
        },
        { message: 'Field of type reference or reference[] must specify a "references" target entity' },
    ).refine(
    // A per-reference display_field override is only meaningful on a
    // reference / reference[] field (it names a field of the *referenced* entity).
        (field) => {
            if (field.display_field === undefined) return true;
            return ['reference', 'reference[]'].includes(field.type);
        },
        { message: 'Field "display_field" is only valid on a reference or reference[] field' },
    ).refine(
        (field) => {
            if (field.compute && field.required) {
                return false;
            }
            return true;
        },
        { message: 'Computed fields must not be marked as required' },
    ).refine(
    // `compute` re-derives the field AFTER the binding-enforced write,
    // so a field that is both computed and bound would have its bound/immutable
    // value silently overwritten by the recompute. The combination is
    // contradictory — reject it at author time.
        (field) => !(field.compute && field.binding),
        { message: 'A field cannot declare both "compute" and "binding" (the recompute would bypass the binding)' },
    ).superRefine((field, ctx) => {
    // Per-type DECLARATION-shape validation, owned by the type module — e.g. `currency`
    // requires `config.default_currency`. Registry-derived (no inline `type === 'currency'`): a type
    // with no declaration rule is skipped, and the module's error message is surfaced verbatim.
        const dv = declarationValidators().get(field.type);
        if (!dv) return;
        const error = dv.validateDeclaration(field);
        if (error) ctx.addIssue({ code: z.ZodIssueCode.custom, message: error });
    }).refine(
    // Enum option values are embedded in `enum_value`
    // sub_name as `<field>.<value>` in contract."semantics/labels". Reject
    // a dot in any option string so the decode (split on first '.') is
    // unambiguous.
        (field) => {
            if (field.options === undefined) return true;
            return field.options.every(v => !v.includes('.'));
        },
        { message: 'enum field options must not contain "." (reserved for enum_value encoding)' },
    ).superRefine((field, ctx) => {
    // `constraints` is closed + type-aware. Validate the block
    // against the field type's `.strict()` constraint schema so an unknown key
    // OR a key not valid for this type is rejected at publish (never dropped).
        if (!field.constraints) return;
        // CONSTRAINTS_BY_TYPE is exhaustive over FieldSchema.type; a future field
        // type (e.g. the sibling `duration` feature) MUST add its entry here — a
        // missing one surfaces loudly at publish rather than silently accepting an
        // unvalidated block.
        const constraintSchema = CONSTRAINTS_BY_TYPE[field.type];
        const result = constraintSchema.safeParse(field.constraints);
        if (!result.success) {
            for (const issue of result.error.issues) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    message: `field "${field.name}" (type ${field.type}) has invalid constraints: ${issue.message}`,
                    path: ['constraints', ...issue.path],
                });
            }
        }
    }) as S;
}

export const FieldSchema = refineFieldDeclaration(z.object(FIELD_SHAPE).strict());

/**
 * A value declared in the field vocabulary: a field's declaration plus a `description`. Flow `schemas`
 * fields and flow trigger `inputs` are declared with it, so one definition of a type, its options and its
 * constraints serves entities, flows and trigger inputs. `compute`, `binding`, `transitions`, `personal`,
 * `model`, `default` and `options_from` belong to a stored field and are not keys of it: `.strict()` refuses them.
 */
export const ValueDeclarationSchema = refineFieldDeclaration(z.object({
    name: FIELD_SHAPE.name,
    type: FIELD_SHAPE.type,
    description: z.string().optional(),
    required: FIELD_SHAPE.required,
    options: FIELD_SHAPE.options,
    references: FIELD_SHAPE.references,
    display_field: FIELD_SHAPE.display_field,
    constraints: FIELD_SHAPE.constraints,
    config: FIELD_SHAPE.config,
}).strict());

// ============================================================================
// ENTITY-LEVEL CHECKS (entity `checks` — write-time cross-field/cross-record verdicts)
// ============================================================================
// Renamed from `validations` (pure rename — mechanism, shape,
// grammar, fail-closed 422, and audit sink all unchanged). One rule form only:
// a single boolean `expression` over the incoming record and its referenced
// records (no per-type discriminant — `.strict()` rejects a `type` key).
// Structural shape is validated here; expression *parseability* and referenced
// field/relation existence are L1/engine concerns and are enforced at the
// record-service evaluation belt (contract is Layer 0 and cannot import
// `@zarel-ai/expression-engine`), mirroring how `binding.rule` parseability is
// enforced by `assertSupportedBinding` rather than by this schema.
/**
 * The fields of a write GUARD — what fires it, its go-ahead and its message key —
 * shared by an entity's `checks` and an external MCP tool's `checks`, so the two cannot mean
 * different things by one name. An entity check adds the verbs it runs on, its details and the
 * window-limit form, and so reads `expression` without its default, which it applies to a guard
 * alone (`CheckSchema`); a tool's adds nothing, because a tool is called, not created or updated.
 *
 * The go-ahead is `approved_by` (`approval-schemas.ts`): `nobody` refuses, `actor` asks the person acting, `others` holds
 * the write for `approvers` signatures. A guard with none declared is `nobody`.
 * A tool's check takes it as a check does: a headless step's tool call under `others` is HELD for signatures (`tool_call`, regulatory §3),
 * while a conversational call under `actor` is asked of its person.
 */
export const GUARD_FIELDS = {
    // TRIGGER polarity: the guard fires when the expression is TRUE. Optional,
    // default 'true' (always fires) — the unconditional-confirm ergonomics.
    expression: z.string().min(1).optional().default('true'),
    ...GO_AHEAD_FIELDS,
    message: SlugSchema, // i18n key
};

/** The rules the go-ahead of a check, or of a tool's check, obeys (`goAheadIssues`). */
export function refineGuard(
    c: GoAhead,
    ctx: z.RefinementCtx,
): void {
    for (const { path, message } of goAheadIssues(c)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [...path] });
    }
}

/** The verbs a check can run on. */
export const CheckVerbSchema = z.enum(['create', 'update', 'delete']);

/**
 * What fires a check: a verb, `{ transition: <field>.<from>-><to> }` — a stored record's move
 * between two states of one governed field — or `{ update: [field, …] }` — an update that changes one of
 * those fields. A transition and a field update are both updates; `checkVerbsOf` is the one place that says so.
 */
export const CheckTriggerSchema = z.preprocess((t, ctx) => {
    if (typeof t === 'string' && CheckVerbSchema.safeParse(t).success) {
        ctx.addIssue({ code: 'custom', message: `a check's verb is a block: write \`on: [{ kind: verb, verb: ${t} }]\``, path: [] });
        return z.NEVER;
    }
    return t;
}, z.discriminatedUnion('kind', [
    // Every trigger is a block whose `kind` names it (`verb`, `transition`, `update`); a bare verb is refused naming the block.
    z.object({ kind: z.literal('verb'), verb: CheckVerbSchema }).strict()
        .transform((t): CheckVerb => t.verb),
    z.object({ kind: z.literal('transition'), transition: z.string().refine((r) => TransitionRefSchema.safeParse(r).success, 'a transition is written "<field>.<from>-><to>"') }).strict()
        .transform((t): CheckTransitionTrigger => ({ transition: t.transition })),
    z.object({ kind: z.literal('update'), update: z.array(FieldNameSchema).nonempty() }).strict()
        .refine((t) => new Set(t.update).size === t.update.length, 'update must not repeat a field')
        .transform((t): CheckUpdateTrigger => ({ update: t.update })),
]));

/**
 * `count()`, or `sum(<field>)` — what a window limit aggregates over the window's records. A closed
 * shape, not an expression: the runtime aggregates it as ONE SQL aggregate under a lock it takes on
 * the record `over` names, so it is data the runtime reads, never a tree it analyses. Whether the
 * field can be summed is the publish's judgment (`expression-engine`'s `windowLimitErrors`).
 */
export const LIMIT_AGGREGATE_RE = /^(?:count\(\)|sum\(([a-z][a-z0-9_]*)\))$/;

/** A window limit's aggregate, read from its {@link LIMIT_AGGREGATE_RE} spelling. */
export type LimitAggregate = { readonly fn: 'count' } | { readonly fn: 'sum'; readonly field: string };

/** The aggregate `text` spells, or `null` when it spells none. */
export function parseLimitAggregate(text: string): LimitAggregate | null {
    const m = LIMIT_AGGREGATE_RE.exec(text);
    if (!m) return null;
    return m[1] === undefined ? { fn: 'count' } : { fn: 'sum', field: m[1] };
}

/**
 * A WINDOW LIMIT: "the records of this entity that point at the same `over` record, created
 * within `window` before now, aggregate to at most `max`". A write that would take the aggregate
 * past `max` is refused. What each key may name is judged at publish over the whole contract
 * (`windowLimitErrors`); this schema holds the shape.
 */
export const CheckLimitSchema = z.object({
    // The single `reference` field the window is keyed on, and the record a write locks.
    over: FieldNameSchema,
    aggregate: z.string().regex(LIMIT_AGGREGATE_RE, 'aggregate must be count() or sum(<field>)'),
    // A condition over each counted record, as an aggregation's filter is.
    where: z.string().min(1).optional(),
    // A fixed-length ISO-8601 span (`PT24H`, `P1D`, `P7D`): elapsed time ending now. Exactly one of `window` and `calendar`.
    window: z.string().regex(STRICT_FIXED_SPAN_RE, 'window must be a fixed-length ISO-8601 duration — weeks, days, hours, minutes or seconds (PT24H, P1D, P7D); a year or a month has no fixed length: name a calendar period with `calendar:`')
        .refine((w) => !STRICT_FIXED_SPAN_RE.test(w) || fixedSpanMs(w) !== null, 'window must last longer than nothing, and no more milliseconds than a safe integer counts')
        .optional(),
    // The tenant's current calendar day, ISO week (from Monday) or month: counted since it began.
    calendar: z.enum(CALENDAR_PERIODS).optional(),
    // Always an expression, one type: `"5"` is the literal, `account.daily_limit` a bound read off the written record.
    max: z.string({ error: (issue) => (typeof issue.input === 'number' ? `a limit's bound is an expression, not a number: write "${issue.input}" in quotes` : undefined) }).min(1),
}).strict();

/** `<datetime field>`, or `<datetime field> + <duration field>` — an exclusion's `to`, a closed shape over stored fields. */
export const EXCLUSIVE_END_RE = /^([a-z][a-z0-9_]*)(?: \+ ([a-z][a-z0-9_]*))?$/;

/** An exclusion's `to`, read from its {@link EXCLUSIVE_END_RE} spelling. */
export type ExclusiveEnd = { readonly end: string; readonly duration?: string };

/** The end `text` spells, or `null` when it spells none. */
export function parseExclusiveEnd(text: string): ExclusiveEnd | null {
    const m = EXCLUSIVE_END_RE.exec(text);
    if (!m) return null;
    return m[2] === undefined ? { end: m[1] as string } : { end: m[1] as string, duration: m[2] };
}

/** A `match` value of an exclusion's hours: a field of the entity, or `weekday(<a field of it>)`. */
export const WITHIN_MATCH_VALUE_RE = /^(?:([a-z][a-z0-9_]*)|weekday\(([a-z][a-z0-9_]*)\))$/;

/** What a `match` value of {@link ExclusionHoursSchema} spells: the field itself, or the weekday of a field. */
export type WithinMatchValue = { readonly kind: 'field'; readonly field: string } | { readonly kind: 'weekday'; readonly field: string };

/** The value `text` spells, or `null` when it spells none. */
export function parseWithinMatchValue(text: string): WithinMatchValue | null {
    const m = WITHIN_MATCH_VALUE_RE.exec(text);
    if (!m) return null;
    return m[1] !== undefined ? { kind: 'field', field: m[1] } : { kind: 'weekday', field: m[2] as string };
}

/** The key of `within.match` that names the resource (its value is the exclusion's `over` field), or `undefined`. */
export function withinResourceKey(match: ReadonlyArray<ExclusionHoursMatch>): string | undefined {
    return match.find((entry) => parseWithinMatchValue(entry.is)?.kind === 'field')?.field;
}

/** The key of `within.match` that names the day (its value is `weekday(<from>)`), or `undefined`: hours then hold every day. */
export function withinWeekdayKey(match: ReadonlyArray<ExclusionHoursMatch>): string | undefined {
    return match.find((entry) => parseWithinMatchValue(entry.is)?.kind === 'weekday')?.field;
}

/**
 * The hours an exclusion's interval lies within: `entity`, which of its rows apply (`match`),
 * and the two `time` fields a stretch opens and closes at. What each name may name is judged at publish
 * over the whole contract (`exclusiveErrors`); this schema holds the shape, and that a `match` value is
 * a field name or a `weekday(<field>)` call, the whole vocabulary a value has.
 */
export const ExclusionHoursSchema = z.object({
    entity: EntityNameSchema,
    match: z.array(z.object({
        field: FieldNameSchema,
        is: z.string().regex(
            WITHIN_MATCH_VALUE_RE,
            'a match value is a field of this entity, or weekday(<a datetime field of this entity>)',
        ),
    }).strict()).min(1, 'match names at least the resource: the hours row of this record\'s `over`'),
    from: FieldNameSchema,
    to: FieldNameSchema,
}).strict();

/**
 * AN EXCLUSION: "no two live records of this entity that share the record `over` names, and
 * that `where` keeps, hold overlapping `[from, to)` intervals". A write that would overlap another is
 * refused. What each key may name is judged at publish over the whole contract; this schema holds
 * the shape.
 */
export const CheckExclusiveSchema = z.object({
    over: FieldNameSchema,
    from: FieldNameSchema,
    to: z.string().regex(EXCLUSIVE_END_RE, 'to must be a datetime field, or <datetime field> + <duration field>'),
    where: z.string().min(1).optional(),
    within: ExclusionHoursSchema.optional(),
}).strict();

/** A detail is a `label` and the `expression` that computes it; a label is declared once per check. */
const CheckDetailSchema = z.object({
    label: z.string().min(1),
    expression: z.string(),
}).strict();

/**
 * One schema for every form of a check, dispatched by KEY, as a binding is: a check carrying
 * `limit:` is a window limit, any other is a guard expression. Every key of both forms is admitted
 * here, so each mistake is named by what it is (`a window limit has no expression`) rather than by
 * a union's "invalid input"; the refinement below holds each form to its own keys, and the
 * transform hands out the typed variant with the guard defaults applied only where they mean
 * something.
 */
/** The kinds a check is: a guard (the default), a window limit, an exclusion. */
export const CHECK_KINDS = ['guard', 'limit', 'exclusive'] as const;

const CheckDeclarationSchema = z.object({
    name: SlugSchema,
    // A check's kind is NAMED, never read off which keys appear: a guard (the default) is judged by its
    // `expression`, a `limit` by its `limit:` block, an `exclusive` by its `exclusive:` block. The block is the kind's
    // own payload: required with it, refused beside any other.
    kind: z.enum(CHECK_KINDS).default('guard'),
    on: z.array(CheckTriggerSchema).nonempty(),
    // `GUARD_FIELDS`' own, without its defaults: a window limit must be told apart from a guard
    // that omitted its expression. The transform applies the guard's defaults.
    expression: GUARD_FIELDS.expression.unwrap(),
    approved_by: GUARD_FIELDS.approved_by,
    approvers: GUARD_FIELDS.approvers,
    approval_timeout_seconds: GUARD_FIELDS.approval_timeout_seconds,
    approval_reminder_seconds: GUARD_FIELDS.approval_reminder_seconds,
    message: GUARD_FIELDS.message,
    details: z.array(CheckDetailSchema)
        .refine((d) => new Set(d.map((x) => x.label)).size === d.length, 'a detail label is declared once per check')
        .optional(),
    limit: CheckLimitSchema.optional(),
    exclusive: CheckExclusiveSchema.optional(),
}).strict();

export const CheckSchema = CheckDeclarationSchema.superRefine((c, ctx) => {
    for (const payload of ['limit', 'exclusive'] as const) {
        if (c.kind === payload && c[payload] === undefined) {
            ctx.addIssue({ code: 'custom', message: `a check of kind '${payload}' declares its \`${payload}:\` block`, path: [payload] });
        } else if (c.kind !== payload && c[payload] !== undefined) {
            ctx.addIssue({ code: 'custom', message: `a \`${payload}:\` block belongs to a check of \`kind: ${payload}\`; this check's kind is '${c.kind}' — declare \`kind: ${payload}\``, path: [payload] });
        }
    }
    if (c.kind === 'guard') {
        if (c.limit === undefined && c.exclusive === undefined) refineGuard(c, ctx);
        return;
    }
    if (c[c.kind] === undefined) return;
    const form = c.kind === 'limit' ? 'a window limit' : 'an exclusion';
    // Not on `CheckLimitSchema` itself: its `shape` is what the limit columns and the published request schema mirror.
    if (c.limit !== undefined && (c.limit.window === undefined) === (c.limit.calendar === undefined)) {
        ctx.addIssue({ code: 'custom', message: 'a window limit declares exactly one of `window` (a fixed-length span ending now) and `calendar` (day, week or month, since it began)', path: ['limit', 'calendar'] });
    }
    // A limit or an exclusion refuses; it never asks. A confirmation re-read under the lock could fire a guard
    // nobody consented to, after the consent was given.
    for (const key of ['approved_by', 'approvers', 'approval_timeout_seconds', 'approval_reminder_seconds'] as const) {
        if (c[key] !== undefined) {
            ctx.addIssue({ code: 'custom', message: `${form} can only deny: it asks nobody, so it declares no \`${key}\``, path: [key] });
        }
    }
    if (c.expression !== undefined) {
        ctx.addIssue({ code: 'custom', message: `${form} has no expression — what fires it is its own declaration`, path: ['expression'] });
    }
    // A delete only takes a record out of a window or an interval, so it can never cross either.
    if (checkVerbsOf(c.on).includes('delete')) {
        ctx.addIssue({ code: 'custom', message: `${form} runs on create and update: a delete cannot cross it`, path: ['on'] });
    }
}).transform((c): Check => {
    const { details } = c;
    const common = { name: c.name, message: c.message, ...(details !== undefined ? { details } : {}) };
    if (c.kind === 'exclusive' && c.exclusive !== undefined) {
        const on = limitTriggersOf(c.on);
        return { ...common, on, exclusive: c.exclusive };
    }
    if (c.kind === 'limit' && c.limit !== undefined) {
        // The refinement refused `delete` on a limit, so this keeps every verb it declared.
        const on = limitTriggersOf(c.on);
        return { ...common, on, limit: c.limit };
    }
    const expression = c.expression ?? 'true';
    return {
        ...common,
        on: c.on,
        expression,
        ...(c.approved_by !== undefined ? { approved_by: c.approved_by } : {}),
        ...(c.approvers !== undefined ? { approvers: c.approvers } : {}),
        ...(c.approval_timeout_seconds !== undefined ? { approval_timeout_seconds: c.approval_timeout_seconds } : {}),
        ...(c.approval_reminder_seconds !== undefined ? { approval_reminder_seconds: c.approval_reminder_seconds } : {}),
    };
});

/** The refinement refused `delete` on a limit or an exclusion, so this keeps every trigger it declared. */
function limitTriggersOf(on: ReadonlyArray<CheckTrigger>): ReadonlyArray<LimitCheckTrigger> {
    return on.filter((t): t is LimitCheckTrigger => t !== 'delete');
}

// ============================================================================
// ENTITY ENRICHMENT SCHEMAS
// ============================================================================

export const ToolHintsSchema = z.object({
    when_to_use: z.string().optional(),
    when_not_to_use: z.string().optional(),
    prerequisites: z.string().optional(),
}).strict();

const _reservedEntityNames = new Set<string>(RESERVED_INTENT_NAMESPACES);

/**
 * Entity names a FIXED MCP tool name already claims, each with the tool that claims it.
 *
 * ══ WHY A SECOND LIST, WHEN `RESERVED_INTENT_NAMESPACES` EXISTS ══
 *
 * That list guards the INTENT namespace, and its own comment says so: it stops a stray
 * `contract.read` parsing as record CRUD on an entity named `contract`. This is the same shape in
 * a DIFFERENT namespace, and the difference is why the first list does not cover it.
 *
 * `mcp-server` composes record tools as `<verb>_<entity>` — `create`, `get`, `list`, `update`,
 * `delete` — into the SAME flat namespace as tools with fixed names. Two of those fixed names
 * decompose into a record verb plus a legal entity name:
 *
 *     get_flow_instance          =  get_  + flow_instance
 *     list_state_machine_events  =  list_ + state_machine_events
 *
 * `flow_instance` satisfies `EntityNameSchema` and is not a reserved intent namespace, so a tenant
 * could declare it — and `McpServer.registerTool` then threw `Tool get_flow_instance is already
 * registered`, rejecting `createServerAsync` and taking that tenant's ENTIRE MCP session down, not
 * merely the colliding tool. Refused at the door instead, where the author can rename it, because
 * the alternative is a runtime failure whose cause is three packages away from its symptom.
 *
 * ══ THIS LIST IS DERIVED, NOT REMEMBERED ══
 *
 * `lint-an-entity-name-cannot-shadow-a-tool` recomputes it from `WORKFLOW_TOOL_NAMES`,
 * `MANAGEMENT_TOOL_NAMES` and the record verb prefixes, and fails in BOTH directions — a
 * fifth workflow tool whose name decomposes, or an entry here that no tool name produces. The
 * reserved list that missed these two was hand-kept against the wrong population; this one cannot
 * be, which is the actual repair.
 */
export const ENTITY_NAMES_A_TOOL_NAME_CLAIMS: Readonly<Record<string, string>> = {
    flow_instance: 'the workflow tool `get_flow_instance` is `get_` + this name',
    state_machine_events: 'the workflow tool `list_state_machine_events` is `list_` + this name',
};
const _toolShadowedEntityNames = new Set<string>(Object.keys(ENTITY_NAMES_A_TOOL_NAME_CLAIMS));

/**
 * The order a list of this entity comes back in when its caller names none.
 *
 * The REST list's `sort` shape, `[{field, dir}]`, first entry decides first, so the author, a REST
 * caller and the model all spell "an order" the same way. `dir` is REQUIRED, not defaulted: a
 * schema default is materialised at parse, and the stored declaration should be what the author
 * wrote. Whether a field can be ordered by is a question about the ENTITY, so it is answered by
 * `validateDefaultSorts` over the contract, not here.
 */
export const DefaultSortSchema = z.array(z.object({
    field: FieldNameSchema,
    dir: z.enum(['asc', 'desc']),
}).strict()).min(1, 'default_sort must not be empty — omit it to list newest first').refine(
    (entries) => new Set(entries.map((s) => s.field)).size === entries.length,
    'default_sort names a field twice — the second entry could never decide anything',
);

/** The width of `contract.entities.sync_source`, in bytes, so it stays a key of the sync door's log. */
export const ENTITY_SYNC_SOURCE_MAX = 1024;

/**
 * An event's attribute as the sync door's log and state key it: PostgreSQL's text holds no NUL, and a btree
 * entry is bound in BYTES (2704), which an `id` and a `source`, or a `subject`, stay under together. Past
 * that, an event is refused for what it is, and would otherwise fail inside the write.
 */
export const syncAttributeText = (maxBytes: number): z.ZodType<string> => z.string().min(1)
    .refine((text) => Buffer.byteLength(text, 'utf8') <= maxBytes, `must be at most ${maxBytes} bytes`)
    .refine((text) => !text.includes('\0'), 'must hold no NUL');

/**
 * ADR-0152 D6: the one CloudEvents `source` this entity admits, and the field holding the external
 * system's key. An absolute URI, because it is compared byte for byte with every event's.
 */
export const EntitySyncSchema = z.object({
    key: FieldNameSchema,
    source: syncAttributeText(ENTITY_SYNC_SOURCE_MAX).refine((source) => URL.canParse(source), 'sync.source must be an absolute URI'),
}).strict();

/**
 * `entities[].records` (spec 20261216-200929-contract-provenance, FR-008, FR-009): who writes the entity's records, and
 * whether it holds at most one. `capability` is a writer only a capability's bundle states: a tenant's document naming it
 * is refused here. That `sync` is stated exactly beside `writer: sync` ties two keys, so it is the publish's record-writer
 * pass that answers it (`recordWriterViolations`), as it answers every other rule of the writer.
 */
export const EntityRecordsSchema = z.object({
    writer: z.enum(RECORD_WRITERS).optional(),
    single: z.boolean().optional(),
    sync: EntitySyncSchema.optional(),
}).strict().superRefine((records, ctx) => {
    if (records.writer === 'capability') {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['writer'], message: 'records.writer: capability is stated only by the capability that contributes the entity, never by a tenant\'s contract' });
    }
});

export const EntitySchema = z.object({
    name: EntityNameSchema,
    // `label` / `description` moved to sibling i18n files.
    fields: uniqueNames(z.array(FieldSchema), 'field', 'within an entity'),
    display_field: FieldNameSchema.optional(), // The entity's primary label field (defaults to first `unique` field)
    semantic_triggers: z.array(z.string()).optional(),
    tool_hints: ToolHintsSchema.optional(),
    checks: z.array(CheckSchema).optional(), // Entity-level write-time cross-field/cross-record verdicts
    default_sort: DefaultSortSchema.optional(), // List order when the caller names none (absent: created_at desc)
    // ADR-0153 D2: this entity's records are the data subjects a `personal` value is sealed for. One per contract.
    data_subject: z.boolean().optional(),
    // ADR-0153 D2: the `required` `reference` field binding each record of this entity to its data subject.
    subject_field: FieldNameSchema.optional(),
    // Who writes this entity's records, and whether it holds at most one (absent: grants, many).
    records: EntityRecordsSchema.optional(),
}).strict().refine(
    e => e.fields.filter(f => typeof f.constraints === 'object' && f.constraints !== null && ownValue(f.constraints as Record<string, unknown>, 'format') === 'locale').length <= 1,
    { message: 'an entity marks at most one field `format: locale`: it is the language of the person the record is', path: ['fields'] },
).refine(
    e => {
        const names = (e.checks ?? []).map(v => v.name);
        return names.length === new Set(names).size;
    },
    { message: 'check names must be unique within an entity', path: ['checks'] },
).superRefine((e, ctx) => {
    if (_toolShadowedEntityNames.has(e.name)) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Entity name "${e.name}" violates rule "tool-namespace": ${ownValue(ENTITY_NAMES_A_TOOL_NAME_CLAIMS, e.name)}, so this entity's record tool and that tool would claim one MCP name — which fails the whole tenant's MCP session, not just the tool. Rename the entity.`,
            path: ['name'],
        });
    }
    if (_reservedEntityNames.has(e.name)) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Entity name "${e.name}" violates rule "reserved-namespace": must not match a reserved intent namespace (${RESERVED_INTENT_NAMESPACES.join(', ')}). Rename the entity.`,
            path: ['name'],
        });
    }
    if (e.data_subject === true && e.subject_field !== undefined) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Entity "${e.name}" declares both "data_subject" and "subject_field": a data subject's records are their own subjects, so nothing binds them to another.`,
            path: ['subject_field'],
        });
    }
    if (e.name.length < 2) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `Entity name "${e.name}" violates rule "min-length": must be at least 2 characters. Choose a longer slug.`,
            path: ['name'],
        });
    }
});

/** Every property an entity declaration accepts: the export must answer for each (`EntitySerializer`'s entity writer is typed over this). */
export type EntityProperty = keyof z.input<typeof EntitySchema>;

export const RoleSchema = z.object({
    // The DEFINING side of the role-name vocabulary. Named rather than spelled
    // `SlugSchema` here so every REFERENCE to a declared role (`channels[].ceiling[]`)
    // can be built from the same object — see `RoleNameSchema` in reserved-roles.ts.
    name: RoleNameSchema.refine(
        (name) => !(BUILT_IN_ROLE_NAMES as readonly string[]).includes(name),
        { message: `role name is reserved: the platform's role predicate counts ${BUILT_IN_ROLE_NAMES.join(', ')} by derivation, so a tenant may not declare it` },
    ),
    // `label` / `description` moved to sibling i18n files.
    auto_assign: z.boolean().optional().default(false),
    // A `flow` effect's `as_role` may only name a role declared
    // `assumable` (definer-rights elevation, within the plan-ceiling).
    assumable: z.boolean().optional().default(false),
}).strict();
