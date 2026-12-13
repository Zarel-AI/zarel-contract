// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Field-Type vocabulary — the zero-import PURE LEAF.
 *
 * This is the SINGLE hand-written declaration of the field-type vocabulary plus the
 * structural metadata every consumer needs (`backing`/`storage`/`temporal`/`uniqueKey`/
 * `referential`). Every parallel union (`FieldType`, `ENTITY_FIELD_TYPES`, the Zod mirror,
 * `ExpressionType`, `TemporalKind`) derives from `FIELD_TYPE_NAMES` instead of re-listing the
 * literals — enforced by a lint gate.
 *
 * PURE + DEPENDENCY-FREE: no Zod, no SQL, no Knex, no I/O, and
 * no import of ANY module (not even @zarel-ai/core). It is static type-system metadata, identical
 * for every tenant. This is the strongest purity invariant in the graph and it is kept VERBATIM
 * on this leaf: importing the vocabulary costs zero transitive code. Behavior (the capability
 * modules in `types/*.ts` + `registry.ts`) may import `@zarel-ai/core` + `zod`; this leaf may not.
 * Mechanically gated by the `field-types-vocabulary-is-zero-import` dependency-cruiser rule.
 */

/**
 * The JS/JSON primitive a stored field value is. Grounded in `record-validation`
 * `TYPE_VALIDATORS`: `reference` is a number (integer id), `currency` is a JSON
 * object `{amount, currency_code}`, `duration` is a number (milliseconds), `period`
 * is an ISO-8601 calendar string.
 */
export type BackingPrimitive = 'string' | 'number' | 'boolean' | 'json';

/**
 * The comparison/storage discipline at the list-filter seam. All 16 types are
 * physically stored in the one `runtime.records.data` JSONB column; this classifies
 * HOW a value is compared, not a distinct physical column (grounded in `query-utils`):
 *   - `instant`  — ordered on the absolute time line, cast to `::timestamptz` (date, datetime)
 *   - `text`     — canonical-text lexicographic compare, no cast (time, period, string, enum, markdown)
 *   - `number`   — native JSONB numeric compare (number, duration, reference)
 *   - `boolean`  — native JSONB boolean compare (boolean)
 *   - `jsonb`    — structured blob, no scalar order (enum[], reference[], currency, address, geolocation)
 */
export type StorageKind = 'text' | 'number' | 'boolean' | 'instant' | 'jsonb';

/**
 * The temporal sub-kind (null = non-temporal). This distinction is load-bearing: it
 * lets `TemporalKind` (`date|datetime|time` — the text/instant-comparable temporals)
 * derive EXACTLY, excluding the number-backed spans, while `ExpressionType` includes
 * all temporals.
 *   - `instant`       — a point on the absolute time line (date, datetime)
 *   - `time-of-day`   — a wall-clock time, compared as canonical text (time)
 *   - `span`          — a number-backed elapsed duration in ms (duration)
 *   - `calendar-span` — an ISO-8601 calendar period, no total order (period)
 */
export type TemporalDimension = 'instant' | 'time-of-day' | 'span' | 'calendar-span';

/**
 * How a value takes part in ARITHMETIC (null = it does not). Read by the expression type-inference
 * pass, which asks this instead of naming a type: a `currency` is a `{ amount, currency_code }`
 * object, so `limit * 1.5` is a legal money operation while `amount <= limit` — a bare number
 * against a coded amount — is not, and neither fact is visible from `backing` alone (`json` also
 * covers `address` and `geolocation`, which carry no magnitude at all).
 *   - `scalar`       — a bare number; every arithmetic operator applies and yields one back
 *   - `coded-amount` — a magnitude carrying a unit that must AGREE before two of them combine
 * The number-backed temporal spans are deliberately NOT listed: `duration`'s arithmetic is the
 * temporal algebra (`TemporalDimension`), and two owners for one operator is how a rule ends up
 * applied twice or not at all.
 */
export type ArithmeticKind = 'scalar' | 'coded-amount';

/**
 * The uniqueness-keying discipline — how a `constraints.unique` value is keyed
 * in the `records/unique` reflection index. DISTINCT from `storage` (comparison): `date` and `datetime`
 * both compare as `instant`, but only `datetime` uniques by its resolved instant (`value_instant`);
 * `date` — like every other type — uniques by canonical text (`value_text`). So instant-keyed
 * uniqueness is `{datetime}` only, narrower than `storage: 'instant'` = `{date, datetime}`, and cannot
 * be derived from `storage`. (The parallel DB trigger keys the same `{datetime}` fact in SQL;
 * the registry holds no SQL.)
 *   - `instant` — keyed by the resolved UTC instant (`value_instant ::timestamptz`) (datetime)
 *   - `text`    — keyed by canonical text (`value_text`) (every other type, incl. date)
 */
export type UniqueKeyKind = 'text' | 'instant';

/**
 * The 16 field types in canonical order (identical to the prior hand-written
 * `FieldType` / `ENTITY_FIELD_TYPES`). `as const satisfies` preserves the literal
 * `name`/`temporal` types (needed for the type-level temporal-subset derivations)
 * while structurally validating every row. Adding a field type = add one row here
 * (plus its module in `types/<name>.ts`, registered in `registry.ts`).
 *
 * `referential` marks the cross-entity RELATIONSHIP types
 * (`reference`/`reference[]`). Their relationship semantics ("points at which entity",
 * "collection?") are owned by the relationship layer, NOT a
 * field-type capability. The field-type dispatch gate recognizes a legitimate relationship
 * check by asking this metadatum (`get(n).meta.referential`) rather than banning the
 * `reference` literal — so relationship code is not a false positive while a *behavioral*
 * reference dispatch still fails.
 */
export const FIELD_TYPE_DEFINITIONS = [
    { name: 'string', backing: 'string', storage: 'text', temporal: null, uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'number', backing: 'number', storage: 'number', temporal: null, uniqueKey: 'text', referential: false, arithmetic: 'scalar' },
    { name: 'boolean', backing: 'boolean', storage: 'boolean', temporal: null, uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'enum', backing: 'string', storage: 'text', temporal: null, uniqueKey: 'text', referential: false, arithmetic: null },
    // Placed beside `enum` for the same reason `reference[]` sits beside `reference`: the
    // collection reads as a variant of its scalar, and it reuses that scalar's `options`
    // declaration key rather than inventing a parallel one.
    { name: 'enum[]', backing: 'json', storage: 'jsonb', temporal: null, uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'date', backing: 'string', storage: 'instant', temporal: 'instant', uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'datetime', backing: 'string', storage: 'instant', temporal: 'instant', uniqueKey: 'instant', referential: false, arithmetic: null },
    { name: 'time', backing: 'string', storage: 'text', temporal: 'time-of-day', uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'period', backing: 'string', storage: 'text', temporal: 'calendar-span', uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'duration', backing: 'number', storage: 'number', temporal: 'span', uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'reference', backing: 'number', storage: 'number', temporal: null, uniqueKey: 'text', referential: true, arithmetic: null },
    { name: 'reference[]', backing: 'json', storage: 'jsonb', temporal: null, uniqueKey: 'text', referential: true, arithmetic: null },
    { name: 'currency', backing: 'json', storage: 'jsonb', temporal: null, uniqueKey: 'text', referential: false, arithmetic: 'coded-amount' },
    { name: 'address', backing: 'json', storage: 'jsonb', temporal: null, uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'geolocation', backing: 'json', storage: 'jsonb', temporal: null, uniqueKey: 'text', referential: false, arithmetic: null },
    { name: 'markdown', backing: 'string', storage: 'text', temporal: null, uniqueKey: 'text', referential: false, arithmetic: null },
] as const satisfies readonly {
    name: string;
    backing: BackingPrimitive;
    storage: StorageKind;
    temporal: TemporalDimension | null;
    uniqueKey: UniqueKeyKind;
    referential: boolean;
    arithmetic: ArithmeticKind | null;
}[];

/** The union of the 16 canonical field-type names — the ONE vocabulary source. */
export type FieldTypeName = typeof FIELD_TYPE_DEFINITIONS[number]['name'];

/**
 * The names whose temporal dimension is exactly `D`, at the type level (narrow, never
 * widened). Consumers derive their temporal subsets from this:
 *   - `TemporalKind` (data-access) = `NamesWithTemporalDimension<'instant' | 'time-of-day'>` → date|datetime|time
 *   - the temporal part of `ExpressionType` (expression-engine) = `TemporalFieldTypeName` → all five temporals
 */
export type NamesWithTemporalDimension<D extends TemporalDimension> =
    Extract<typeof FIELD_TYPE_DEFINITIONS[number], { temporal: D }>['name'];

/** Every field-type name with a non-null temporal dimension (date|datetime|time|period|duration). */
export type TemporalFieldTypeName = NamesWithTemporalDimension<TemporalDimension>;

/**
 * The names whose arithmetic kind is exactly `K`, at the type level. `ExpressionType` derives its
 * money member from `NamesWithArithmetic<'coded-amount'>` for the same reason its temporal members
 * derive from the registry: a union that re-states a field-type literal has to be hand-synced, and
 * `lint-field-type-dispatch` exists because that hand-syncing failed.
 */
export type NamesWithArithmetic<K extends ArithmeticKind> =
    Extract<typeof FIELD_TYPE_DEFINITIONS[number], { arithmetic: K }>['name'];

/**
 * One immutable field-type declaration: the pure structural metadata a capability module
 * composes with its behavior (`FieldTypeModule.meta`). This is the
 * earlier `FieldTypeDefinition` grown one field (`referential`).
 */
export interface FieldTypeMeta {
    readonly name: FieldTypeName;
    readonly backing: BackingPrimitive;
    readonly storage: StorageKind;
    readonly temporal: TemporalDimension | null;
    readonly uniqueKey: UniqueKeyKind;
    readonly referential: boolean;
    readonly arithmetic: ArithmeticKind | null;
}

/** The ordered vocabulary — the single source every parallel union derives from. */
export const FIELD_TYPE_NAMES: readonly FieldTypeName[] = FIELD_TYPE_DEFINITIONS.map((d) => d.name);

/** Name → metadata index, built once — `meta()` is O(1) on the per-write hot path (not a linear scan). */
const META_BY_NAME: ReadonlyMap<string, typeof FIELD_TYPE_DEFINITIONS[number]> =
    new Map(FIELD_TYPE_DEFINITIONS.map((d) => [d.name, d]));

/** All 16 metadata rows, in canonical order. Metadata-only consumers import THIS leaf (zero transitive cost). */
export function metas(): readonly FieldTypeMeta[] {
    return FIELD_TYPE_DEFINITIONS;
}

/**
 * The metadata for a field-type name. Total over `FieldTypeName` (every name has a row). The
 * return type is NARROWED to the specific name (`meta('date').name` is `'date'`) so a module built
 * with `meta('date') satisfies FieldTypeModule` carries its literal name — which the registry's
 * exhaustiveness check reads to make "a field-type with no module" a COMPILE error.
 */
export function meta<N extends FieldTypeName>(name: N): FieldTypeMeta & { readonly name: N } {
    const def = META_BY_NAME.get(name);
    if (!def) {
        // Unreachable for a well-typed `FieldTypeName`; guards a caller that cast around the type.
        throw new Error(`field-type vocabulary: no definition for '${name}'`);
    }
    return def as FieldTypeMeta & { readonly name: N };
}

/** The names whose metadata matches a predicate, in canonical order. */
export function namesWhere(predicate: (def: FieldTypeMeta) => boolean): readonly FieldTypeName[] {
    return FIELD_TYPE_DEFINITIONS.filter(predicate).map((d) => d.name);
}

/**
 * The deepest `constraints` composition nesting the platform supports.
 *
 * A structural fact, so it lives in the leaf: the PUBLISH schema caps authoring at it
 * (`constraint-schemas.ts`) and the EVALUATOR refuses to walk past it
 * (`constraint-validation.ts`). Both from one number, because the alternative is the state this
 * replaced — authoring accepted unbounded nesting via `z.lazy` while the evaluator stopped at 5,
 * so a contract could publish clean and then refuse every write to that field.
 */
export const MAX_COMPOSITION_DEPTH = 5;

/**
 * Structured constraint-violation result. Re-homed to the L0 leaf so a type module's
 * `Validatable.validate` can return it without importing a Layer-≥1
 * package. `record-validation` re-exports this shape for its existing consumers.
 */
export interface FieldValidationError {
    readonly field: string;
    readonly constraint: string;
    readonly expected: unknown;
    readonly actual: unknown;
    readonly message: string;
    /**
     * The violations UNDERNEATH a composition operator, kept structured.
     *
     * `all_of` folds its failing branch's reasons into `actual` as English prose, which an
     * operator can read and a UI cannot translate: the form could say "must satisfy every rule"
     * and not "the ceiling is 850", which is the actionable half. `makeError` never sets this —
     * only the composition sites, which are the only place the sub-errors exist. `message` is
     * unchanged, so the 422 an operator reads is byte-identical.
     */
    readonly causes?: readonly FieldValidationError[];
}

/**
 * Structured validation-error factory. Pure; re-homed to the L0 leaf so a type
 * module can build its own errors. Message format is preserved verbatim.
 */
export function makeError(
    field: string, constraint: string, expected: unknown, actual: unknown,
): FieldValidationError {
    return {
        field,
        constraint,
        expected,
        actual,
        message: `Field '${field}' violates ${constraint}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`,
    };
}
