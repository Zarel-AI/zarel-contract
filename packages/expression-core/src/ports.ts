// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The DI ports the compiler consults.
 *
 * This package is Layer 0: it owns the *shape* of the language, never the *data*. Two things
 * the compiler must consult are data — the function registry (one name → its overloads and
 * their impls) and the field-type temporal classification that decides how a `CalendarOp`
 * anchor dispatches. Both live in L1 (`@zarel-ai/expression-engine`), which supplies them
 * through {@link CompilerPorts} at composition. Holding the interface here and the data there
 * is what keeps the graph edge pointing upward — L1 → L0, never the reverse.
 *
 * {@link ExecutionContext} is the third seam and the only one read at *evaluation* rather than
 * compilation: a compiled closure captures structure at compile time and reads every value
 * through this interface.
 */

import type { CalendarOpNode, CallNode } from './expression-ast.js';

// ============================================================================
// EVALUATION SEAM
// ============================================================================

/**
 * `CalendarArithmetic` — the DI seam for `period` (calendar-span) math.
 *
 * A sibling of `ZoneResolver` (which stays in L1 — the compiler never consults it): the pure
 * language owns only this INTERFACE; the concrete implementation (backed by
 * `@js-temporal/polyfill` — `Temporal.Duration`/`PlainDate`/`ZonedDateTime`) lives in
 * the runtime (the sole polyfill site) and is INJECTED into the runtime
 * {@link ExecutionContext}. A calendar span is non-uniform (a month is 28–31d; a day across DST
 * is 23/24/25h), so this math cannot run on a numeric epoch/instant in the pure engine. Each
 * method returns the operand kind's engine form (date→epoch, datetime→instant, period→canonical
 * string); `null` is fail-closed (malformed span, DST-gap landing).
 */
export interface CalendarArithmetic {
    /** `date ± period → date`. In/out: UTC-midnight epoch-ms. Month-end clamp, leap-year correct. */
    addPeriodToDate(dateEpochMs: number, period: string, sign: 1 | -1): number | null;
    /**
     * `datetime ± period → datetime`. `storedDatetime` is the raw `wallClock±oo:oo[Zone]` form (the
     * instant discarded the zone); returns the resulting INSTANT (epoch-ms), wall-clock preserving
     * across DST (gap → null, overlap → earlier).
     */
    addPeriodToDatetime(storedDatetime: string, period: string, sign: 1 | -1): number | null;
    /** `period ± period → period`. Symbolic; returns a canonical ISO-8601 string. */
    addPeriods(a: string, b: string, sign: 1 | -1): string | null;
}

/**
 * Runtime context passed to compiled expressions.
 *
 * - `field(name)` — read a local field value from the current record
 * - `resolve(entity)` — navigate to a referenced record (returns record or null)
 * - `collection(entity)` — fetch all related records for aggregation
 *
 * Every member is **synchronous** by contract: asynchrony lives in the construction of
 * a context, never in reading through one. Making any of these lazy must be a loud decision.
 */
export interface ExecutionContext {
    field(name: string): unknown;
    resolve(entity: string): Record<string, unknown> | null;
    collection(entity: string): ReadonlyArray<Record<string, unknown>>;
    /**
     * Resolve a `datetime` literal's RFC 9557 text (`datetimeLiteralText`) to a UTC-ms instant,
     * through the same parse a stored value goes through; a literal that names no instant —
     * an offset its zone does not have, a DST gap — is `null`. Provided by the record-service
     * execution-context builder; ABSENT in a datetime-less context, in which case a
     * `DatetimeLiteral` evaluates to `null` (fail-safe — null propagates and the comparison
     * rejects rather than corrupting).
     */
    //
    // A PROPERTY with a function type, not a method signature, and the difference is the
    // contract: `compileAggregation` forwards this seam by REFERENCE into the row context
    // (`resolveDatetime: parentContext.resolveDatetime`), which is only sound if the
    // implementation needs no `this`. A method signature says the opposite is allowed, and
    // `unbound-method` was right to ask. Written this way the type states what the comment
    // above claims, and an implementation that reached for `this` would not fit.
    resolveDatetime?: (raw: string) => number | null;

    /**
     * The RAW stored `datetime` string (`wallClock±oo:oo[Zone]`) for a field, needed by
     * `datetime ± period` calendar math (the canonicalized instant discarded the zone). Provided by
     * the record-service context builder alongside the canonicalized instant; ABSENT in a
     * datetime-less context (→ a `CalendarOp` on datetime evaluates to `null`, fail-safe).
     * A PROPERTY, as the other seams are: an aggregation's row context separates it from them.
     */
    rawDatetime?: (name: string) => string | null;

    /**
     * Canonicalize a promoted `period` literal to its canonical string (for structural `==`).
     * A property with a function type for the same reason as `resolveDatetime` above: it is
     * forwarded by reference into the aggregation row context.
     */
    resolvePeriod?: (raw: string) => string | null;

    /** The injected calendar-arithmetic resolver (polyfill-confined). Absent → `CalendarOp` → null. */
    calendar?: CalendarArithmetic;

    /**
     * The current instant (epoch-ms) for `now()`/`today()`. Injected ONLY by the checks
     * evaluation-context builder, which reads the wall clock ONCE and closes over it, so every
     * `now()`/`today()` in one expression agrees (determinism). Deliberately ABSENT in the
     * computed-field context → a computed `now()`/`today()` throws a loud eval error (defense in
     * depth behind the checks-only publish gate). The engine never reads `Date.now()` itself.
     *
     * A PROPERTY, for the reason `resolveDatetime` is one: an aggregation's row context carries the
     * evaluation's seams by reference, this one included.
     */
    clock?: () => number;

    /**
     * The tenant timezone (the single source `interaction.defaults.timezone`), for
     * `today()`, `datetime(date,time)`, and wall-clock extraction over `now()`. Not
     * non-deterministic, so it may be injected in BOTH contexts. Absent/`null` → those functions
     * fail closed (null), matching the zoneless-value policy. A PROPERTY, as `clock` is.
     */
    tenantZone?: () => string | null;

    /**
     * The ONE polyfill-touching op — resolve an instant to its tenant-TZ wall-clock string
     * (`YYYY-MM-DDTHH:MM:SS[.fff]`). Injected by the runtime (the sole polyfill
     * site; the language holds only this interface). Needed by `today()` and by wall-clock
     * extraction applied to `now()` (a bare instant). Both parse the result with the SAME pure
     * wall-clock parser used for stored datetimes → one wall-clock code path. `null` zone → `null`.
     *
     * A PROPERTY, for the reason `resolveDatetime` is one: the aggregation row context forwards it
     * by reference, since a zoned datetime literal's wall-clock is read through it.
     */
    instantToWallClock?: (instant: number, zone: string | null) => string | null;
}

/** A compiled expression: structure captured at compile time, values read at evaluation. */
export type CompiledExpression = (ctx: ExecutionContext) => unknown;

// ============================================================================
// COMPILATION PORTS
// ============================================================================

/**
 * The runtime half of a resolved function overload — the only part of an L1 `FunctionSignature`
 * the compiler needs. Deliberately narrower than the L1 type (which also carries the publish-time
 * parameter/return types): L0 must not know how typing resolves an overload, only how to invoke
 * the one that was resolved.
 */
export interface RuntimeFunctionSignature {
    /**
     * The overload reads its `datetime` argument's WALL-CLOCK. When set, the compiler compiles
     * argument 0 to its raw wall-clock string rather than its instant, so `impl` receives a string.
     */
    readonly requiresWallClockOperand?: boolean;
    /** The pure implementation. `values` are the evaluated arguments; `ctx` exposes the seams. */
    readonly impl: (values: readonly unknown[], ctx: ExecutionContext) => unknown;
}

/**
 * How a `CalendarOp` anchor dispatches. The three branches are properties of the
 * anchor's *classification*, not of its type name — L1 derives them from the field-type registry
 * (`TemporalArithmetic.dimension`, `SqlComparable.storedForm`), never by re-enumerating names.
 *
 * - `calendar-span` — `period ± period`, symbolic string math
 * - `plain-instant` — a `date` anchor, carried as a UTC-midnight epoch
 * - `zoned-instant`  — a `datetime` anchor, whose raw `wallClock[Zone]` must be recovered
 */
export type CalendarAnchorKind = 'calendar-span' | 'plain-instant' | 'zoned-instant';

/**
 * The ports the compiler is bound to at composition. Supplied once by L1, captured by the
 * compiler closure — never read per evaluation.
 */
/**
 * A value that is a MAGNITUDE plus a UNIT — a scalar that only combines with another of the same
 * unit. `currency` is the one the platform ships; nothing here names it.
 *
 * WHY THIS IS A PORT AND NOT A MODULE. `expression-core` is the layer-0 kernel: the layer table
 * says registry data reaches it "injected from L1 via DI ports", exactly as the function registry
 * and the temporal classification already do. The first shape of money support ignored that — it
 * put the `{ amount, currency_code }` shape and its recognition INTO this package, then kept the
 * copy honest with a lint gate. A gate policing a mirror is the thing the capability pattern
 * exists to remove. The algebra below is generic over this interface; the SHAPE belongs to the
 * field type that owns it.
 *
 * The mirror that remains is this INTERFACE, declared once here and once as a field-type
 * capability, because the module import surface admits neither package. That mirror is checked by
 * the COMPILER at every wiring site — each one imports both — which is what the deleted gate
 * clause was doing by hand.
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
}

export interface CompilerPorts {
    /**
     * Resolve a `Call` node to the overload to invoke, by `(arity, wallClockOperand)`. `undefined`
     * means no overload matched — publish already rejects that, so the compiler emits a defensive
     * throwing closure rather than failing the compile.
     */
    resolveFunction(node: CallNode, argCount: number): RuntimeFunctionSignature | undefined;

    /** Classify a `CalendarOp` anchor into its dispatch branch. */
    classifyCalendarAnchor(leftKind: CalendarOpNode['leftKind']): CalendarAnchorKind;

    /**
     * The handler for values that are a magnitude plus a unit, or `null` where the caller has
     * decided there are none. REQUIRED and explicitly nullable rather than optional: a compiler
     * built without one silently coerces such a value to `number` and yields `NaN`, and an omitted
     * argument is not a decision. There are three production compilers; each says which it is.
     */
    codedMagnitude: CodedMagnitude | null;
}
