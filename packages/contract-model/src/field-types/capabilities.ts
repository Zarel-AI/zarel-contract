// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Field-type capability interfaces — the pure L0 contract a type module
 * implements. Adding/altering a field type is implementing these; consumers depend only on
 * these + the registry, never on a per-type name literal.
 *
 * PURE: every method returns data / strings / errors / a Zod schema — never Knex, SQL
 * execution, I/O, or an LLM. Import surface is `vocabulary.ts` + `zod`
 * only (Zod is L0-legal) — gated by `field-types-modules-core-zod-only`.
 */

import type { ZodTypeAny } from 'zod';
import type { FieldTypeName, FieldTypeMeta, FieldValidationError, TemporalDimension } from './vocabulary.js';

/**
 * The minimal, pure field view a capability reads — the subset a validator/zod-builder
 * actually needs. Each concern adapter maps its own (higher-layer) field shape
 * to this so the module stays L0-pure.
 */
export interface FieldView {
    readonly name: string;
    readonly options?: readonly string[];                  // enum members
    readonly references?: string;                          // reference/reference[] target entity (relationship metadata only)
    readonly constraints?: Readonly<Record<string, unknown>>; // the field's `constraints` block — a ZodProducing schema layers its own type-valid keys
}

/** Universal — every type validates its stored value. Pure: returns an error or null, never throws. */
export interface Validatable {
    validate(view: FieldView, value: unknown): FieldValidationError | null;
}

/** Universal — the Zod schema the MCP/tool surface uses for this field. Zod is L0-legal. */
export interface ZodProducing {
    zodSchema(view: FieldView): ZodTypeAny;
}

/**
 * Opt-in — value conformance against the field's own `constraints` block (relocated
 * from `record-validation`). Distinct from `Validatable`, which answers "is this
 * a well-formed value OF THIS TYPE"; this answers "does it satisfy the rules the AUTHOR declared".
 *
 * OPT-IN, and the absence is the answer: a type with no value-shape constraint keys
 * (`BaseConstraintsSchema` — boolean, enum, period, reference, address, geolocation) implements
 * nothing, and `module.ConstraintValidatable === undefined` is the typed fact consumers dispatch
 * on. It replaces a hand-written partial `CONSTRAINT_DISPATCHERS` map keyed by field-type STRING,
 * whose partialness could only be pinned by a test naming two types by hand — the same reasoning
 * that kept `Uniqueable` from becoming a capability, applied in the other direction.
 *
 * Composition (`all_of`/`any_of`/`one_of`/`not`) is NOT a module's business: it is type-independent
 * and recurses back through this capability. `constraint-validation.ts` owns it.
 *
 * Pure: returns errors, never throws, and never sees a value its `Validatable` sibling rejected.
 */
export interface ConstraintValidatable {
    validateConstraints(view: FieldView, value: unknown): FieldValidationError[];
}

/** Universal — the Zod schema for this type's `constraints` block (a closed surface). */
export interface Constrainable {
    constraintSchema(): ZodTypeAny;
}

/**
 * Opt-in — a list-filter comparison discipline. A DESCRIPTOR, never a SQL string: the
 * `data-access` adapter compiles `compareAs`/`storedForm` into the Knex-bound
 * fragment it already emits today, so no SQL dialect leaves L0. `normalizeLiteral` maps a caller
 * literal to the canonical stored form (pure; `null` = a value that can never match).
 */
export interface SqlComparable {
    /**
     * Ordering discipline. `instant` casts to `::timestamptz` (date/datetime); `numeric` casts to
     * `::numeric` (number/duration); `text` compares the extracted text as-is (time, whose
     * write-canonical fixed-width form orders lexicographically = chronologically).
     *
     * `numeric` exists because a JSONB extraction is TEXT: without it a `number` column ordered
     * 10 before 9. Proven against Postgres — `ORDER BY (d->>'n')` gives 10,100,2,9 where
     * `::numeric` gives 2,9,10,100.
     */
    readonly compareAs: 'instant' | 'numeric' | 'text';
    /**
     * How the stored value is shaped before the comparison. `zoned` (datetime) carries a `[Zone]`
     * tag to strip; `plain` (date) is a bare instant; `text` (time) is write-canonical text;
     * `numeric` (number, duration, reference) is a JSON number.
     *
     * `numeric` exists so the number-backed types can state what they ARE. They briefly claimed
     * `text`, which was false and unreachable — the only reader is the temporal SQL builder — and an
     * unreachable lie is the worst kind: the day the FILTER path is widened to this discipline, a
     * `text` stored form would emit a text comparison and silently reintroduce the 10-before-9
     * defect on filtering.
     */
    readonly storedForm: 'zoned' | 'plain' | 'text' | 'numeric';
    normalizeLiteral(value: unknown): string | null; // caller literal → canonical stored form
}

/**
 * Opt-in — temporal classification. The arithmetic ALGEBRA stays in `expression-engine`
 * (the single temporal authority); a module supplies only its `dimension`. The calendar-op
 * compiler dispatches on `dimension` (+ the anchor's `SqlComparable.storedForm` to split the
 * `instant` anchors date/datetime), never on a type name.
 */
export interface TemporalArithmetic {
    readonly dimension: TemporalDimension; // instant | time-of-day | span | calendar-span
}

/**
 * The declaration sub-fields a `DeclarationValidatable` check reads — the shape of a field's
 * *declaration* (authoring/publish time), distinct from the stored VALUE (`FieldView`) and from
 * the `constraints` block (`Constrainable`). Concern adapters (the contract parser, field-service)
 * map their field object to this.
 */
export interface FieldDeclarationView {
    readonly options?: readonly string[];                  // enum members
    readonly config?: Readonly<Record<string, unknown>>;   // e.g. currency's `default_currency`
    readonly references?: string;                          // reference target entity
    readonly constraints?: unknown;                        // the `constraints` block, for a declaration rule that reads one key of it (`currency_codes`)
}

/**
 * Opt-in — a per-type DECLARATION-shape rule: whether a
 * field's *declaration* is well-formed for this type, e.g. `currency` requires `config.default_currency`,
 * `enum` requires non-empty `options`. Returns an error message or `null`. Retires the hand-written
 * per-type refines in `entity-schemas`/`field-service` (the type owns declaration-shape knowledge, so
 * adding a type with a required config is one module edit — no silent-miss). Distinct from
 * `Constrainable` (the `constraints` block) — this validates the `config`/`options` declaration.
 */
export interface DeclarationValidatable {
    validateDeclaration(decl: FieldDeclarationView): string | null;
}

/**
 * Opt-in — the type draws its values from a CLOSED SET declared as the field's `options`.
 *
 * ONE METHOD, and it is about the VALUE'S SHAPE rather than about membership. Membership already
 * has exactly one predicate — `Validatable.validate`, which the closed-set design exists to
 * keep singular — and a caller that wants to ask it about a vocabulary MEMBER has to hand it a
 * value, not a member. For `enum` those are the same string; for `enum[]` they are not, and the
 * difference is the whole reason this capability exists: the publish-time narrowing check handed
 * `rejects` a bare member, `enum[]`'s validator opens with `!Array.isArray(value)`, so EVERY
 * `enum[]` field carrying options answered "narrows" on EVERY publish. That ran the full stored-
 * value census inside the open import transaction, and a stored value that fails under the
 * UNCHANGED descriptor turned a byte-identical re-publish into a 422.
 *
 * The alternative was a branch on the type name at the call site, which is what
 * `lint-field-type-dispatch`'s census forbids, or a set difference over the two `options`
 * lists, which would be a second membership predicate. The knowledge that a collection
 * type embodies one member as a one-item list belongs to the collection type.
 *
 * Absence is the answer, the way it is for every opt-in capability here: a type with no declared
 * vocabulary has no narrowing to detect.
 */
export interface ClosedSet {
    /** The value a record holds when it holds exactly this one vocabulary member. */
    valueOfMember(member: string): unknown;
}

/**
 * Opt-in — a value that is a MAGNITUDE plus a UNIT (`currency`: an amount plus its code). The module
 * supplies only how to READ and REBUILD the parts; the arithmetic ALGEBRA stays in the expression
 * kernel, which is where the operators live — the same division `TemporalArithmetic` states, and for
 * the same reason: `coded · number` mixes a coded value with a bare one, so no single type owns it.
 *
 * DECLARED HERE AND MIRRORED in `expression-core`'s `CompilerPorts`, because the module import
 * surface (`field-types/` + `@zarel-ai/core` + `zod`) admits neither package. Unlike a hand-kept
 * mirror, this one is checked by the COMPILER at every wiring site — each imports both — so a drift
 * is a build failure rather than something a lint gate has to notice.
 */
export interface CodedMagnitude {
    /** Recognise a stored value of this type by SHAPE. A value-level fold has no types to ask. */
    owns(value: unknown): boolean;
    /** The scalar part. */
    magnitudeOf(value: unknown): number;
    /** The unit that must AGREE before two of these combine. */
    unitOf(value: unknown): string;
    /**
     * EXACT arithmetic. The kernel decides which operators are legal and what they yield; the
     * handler does the arithmetic, because only the type knows its magnitude is not a binary float
     * (`currency`: `10.1 + 20.2` is `30.3`, not `30.299999999999997`). Each returns a value of the
     * same type and unit as its coded operand. `add`/`subtract` take two of one unit, which the
     * kernel has already checked agree; `divide`'s divisor is never zero.
     */
    add(left: unknown, right: unknown): unknown;
    subtract(left: unknown, right: unknown): unknown;
    /** A coded value times a bare number, either order. */
    scale(value: unknown, by: number): unknown;
    /** A coded value divided by a bare number. */
    divide(value: unknown, by: number): unknown;
    /**
     * The SQL for aggregating the stored values of this type — what the kernel cannot know, since the
     * stored shape is the type's. Asked by `aggregation-push` for a stored field's `sum`, `min` and
     * `max`; `avg` and any arithmetic stay the engine's.
     */
    readonly sql: CodedAggregateSql;
}

/** A SQL text with its positional bindings, in order. */
export interface SqlText {
    readonly sql: string;
    readonly bindings: readonly unknown[];
}

/**
 * How a coded type's stored values aggregate in SQL, with the semantics of the in-memory evaluator:
 * a row holding no value is skipped, no row with a value gives `null` (no `COALESCE`), the amount is
 * exact, and two units are a rule error — never a bare-amount total.
 */
export interface CodedAggregateSql {
    /**
     * An expression aggregating `value` — a SQL expression reading the stored JSON of one row — with
     * `fn`. It answers `NULL` over no value, the rebuilt value, or a marker {@link read} refuses when
     * more than one unit was present. `value` is repeated in the text, so its bindings repeat with it.
     */
    aggregate(fn: 'sum' | 'min' | 'max', value: SqlText): SqlText;
    /** The value {@link aggregate} answered, parsed from the database; throws a rule error on two units. */
    read(raw: unknown): unknown;
}

/**
 * Opt-in — how a stored value of this type reads as TEXT.
 *
 * For the types whose stored form is a JSON object there was no answer, so every consumer that
 * interpolates a value into prose got `JSON.stringify` — an LLM instruction reading
 * *"increase to {"amount":12000,"currency_code":"BRL"}"*. That is not a currency problem: it is
 * every json-backed type, and the fix belongs to the type that knows what its value MEANS.
 * Returns `null` for a value this type does not own, so a composer can ask each in turn.
 */
export interface TextRenderable {
    renderText(value: unknown): string | null;
}

/**
 * Opt-in — a value of this type identifies a person by what it IS (an `address`), so a declaration of
 * it must classify itself `personal: true` or `personal: false`. The type that knows says so;
 * the publish rule asks the registry rather than naming the type.
 */
export interface IdentifiesPerson {
    /** How the refusal names the declaration, after the field: `is an address`. */
    readonly refusalPhrase: string;
}

/**
 * The self-contained module a `types/<name>.ts` default-exports. Composes the
 * structural metadata (`meta`, from `vocabulary.ts`) with the capability implementations the
 * type HAS. Absence of an optional capability is a typed fact (`module.SqlComparable === undefined`)
 * — the answer consumers dispatch on, replacing today's hard-coded name-exclusion lists.
 */
export interface FieldTypeModule {
    readonly meta: FieldTypeMeta;
    readonly Validatable: Validatable;
    readonly ZodProducing: ZodProducing;
    readonly Constrainable: Constrainable;
    readonly ConstraintValidatable?: ConstraintValidatable;
    readonly SqlComparable?: SqlComparable;
    readonly TemporalArithmetic?: TemporalArithmetic;
    readonly CodedMagnitude?: CodedMagnitude;
    readonly TextRenderable?: TextRenderable;
    readonly DeclarationValidatable?: DeclarationValidatable;
    readonly ClosedSet?: ClosedSet;
    readonly IdentifiesPerson?: IdentifiesPerson;
}

// Note: uniqueness KEYING is a single structural fact (`text`/`instant`) carried by the
// `vocabulary.ts` `uniqueKey` metadatum — consumed by record-service from the zero-import leaf
// and paralleled by the DB trigger. A `Uniqueable` capability would be a
// single-implementer (`datetime`) second source of truth for that same fact, so it is
// intentionally NOT a capability.

/** Convenience alias — the name a module is keyed by in the registry. */
export type { FieldTypeName };
