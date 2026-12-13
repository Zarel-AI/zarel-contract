// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Function registry — the SINGLE data-driven authority for every
 * function call in the expression engine, consulted by BOTH publish-time type inference
 * (`type-inference.ts` `Call` arm) and runtime dispatch (the L0 compiler's `compileCall`,
 * reached through the `resolveFunction` port). It replaces the former fork: an ad-hoc `joinTypes(args)` inference arm
 * and a hardcoded runtime `switch`. One name → an ordered list of overloaded signatures,
 * each carrying its OWN pure `impl`, so typing and evaluation can never drift.
 *
 * Design invariants:
 *  - **Pure.** Impls use only pure helpers + the injected `ExecutionContext` seams
 *    (`clock`/`tenantZone`/`instantToWallClock`/`resolveDatetime`/`resolvePeriod`). No
 *    `Date.now`, no `@js-temporal/polyfill` (the one instant→wall-clock op is a
 *    `temporal-zones` seam reached via `ctx.instantToWallClock`).
 *  - **Overloads disjoint** in `(arity, param types)` → resolution is unambiguous.
 *  - **Set membership** (`contains`) is the one function over an `enum[]` value (`string-set`).
 *  - **List removal** (`removes`) is the one function over a `reference[]` value (`reference-list`).
 *  - **Dimension-preserving scalars** (`abs/ceil/floor/round/min/max`) fold in as explicit
 *    per-type rows, preserving the former `joinTypes` typing (`max(date,date)→date`,
 *    `abs(duration)→duration`), `period` excluded from `min/max` (no total order).
 */
import { parseWallClockParts, msOfDayToTimeString, isValidCalendarDate, isValidTimeOfDay, ownValue } from '@zarel-ai/core';
import type { CallNode, ExecutionContext, ExpressionAST } from '@zarel-ai/expression-core';
import { WRITTEN_ROOT, wallClockOfClock } from '@zarel-ai/expression-core';
import type { ExpressionType } from './type-inference.js';
import { epochToISODate, dateToEpoch } from './temporal.js';

/** One overloaded signature of a named function. */
export interface FunctionSignature {
    /** Fixed positional parameter types (matched by position). */
    readonly params: readonly ExpressionType[];
    /** If set, any argument beyond `params` must be this type (variadic tail — `min`/`max`). */
    readonly variadic?: ExpressionType;
    /** Result type. */
    readonly returns: ExpressionType;
    /** `now()`/`today()`: needs `ctx.clock` and is publish-rejected in a computed field (checks-only). */
    readonly requiresClock?: boolean;
    /**
     * The overload reads its `datetime` argument's WALL-CLOCK (extractors/casts over a
     * `datetime`). At publish the argument is restricted to a datetime field ref, a datetime
     * literal, or `now()`; at runtime that argument is compiled to a raw wall-clock
     * string, so `impl` receives the wall-clock string in `values[0]`.
     */
    readonly requiresWallClockOperand?: boolean;
    /**
     * The dimension-preserving scalars (`abs/ceil/floor/round/min/max`). Their result type is the
     * COMMON type of the arguments (`joinTypes` — `max(date,date)`→`date`, `abs(duration)`→`duration`),
     * they never publish-error on argument TYPE (only on arity), and a mixed/`unknown` argument types
     * the call to `unknown` and still evaluates numerically — **exactly the former `Call` arm's
     * behavior** (zero regression: e.g. the `max(elapsed, 0)` clamp idiom keeps publishing).
     * Overload resolution for these is arity-only; every other (typed) function is resolved strictly.
     */
    readonly dimensionPreserving?: boolean;
    /** The pure implementation. `values` are the evaluated arguments (a wall-clock string for a
     *  `requiresWallClockOperand` datetime arg); `ctx` exposes the injected seams. */
    readonly impl: (values: readonly unknown[], ctx: ExecutionContext) => unknown;
}

export type FunctionRegistry = ReadonlyMap<string, readonly FunctionSignature[]>;

// ============================================================================
// PURE IMPL HELPERS
// ============================================================================

const asNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** ISO weekday (1=Mon … 7=Sun) from a JS UTC day-of-week (0=Sun … 6=Sat). */
const isoWeekday = (jsDay: number): number => (jsDay === 0 ? 7 : jsDay);

/** Extract a calendar/weekday component from a `date` engine value (UTC-midnight epoch). */
function dateComponent(epoch: number, part: 'year' | 'month' | 'day' | 'weekday'): number | null {
    const n = asNum(epoch);
    if (n === null) return null;
    const d = new Date(n);
    switch (part) {
    case 'year': return d.getUTCFullYear();
    case 'month': return d.getUTCMonth() + 1;
    case 'day': return d.getUTCDate();
    case 'weekday': return isoWeekday(d.getUTCDay());
    }
}

/** Extract an hour/minute/second component from a `time` engine value (ms-of-day). */
function timeComponent(msOfDay: number, part: 'hour' | 'minute' | 'second'): number | null {
    const n = asNum(msOfDay);
    if (n === null) return null;
    switch (part) {
    case 'hour': return Math.floor(n / 3_600_000);
    case 'minute': return Math.floor(n / 60_000) % 60;
    case 'second': return Math.floor(n / 1000) % 60;
    }
}

/** Extract a component from a `datetime` operand's WALL-CLOCK string (`values[0]`). */
function datetimeComponent(wallClock: unknown, part: 'year' | 'month' | 'day' | 'hour' | 'minute' | 'second' | 'weekday'): number | null {
    const p = parseWallClockParts(wallClock);
    if (!p) return null;
    switch (part) {
    case 'year': return p.year;
    case 'month': return p.month;
    case 'day': return p.day;
    case 'hour': return p.hour;
    case 'minute': return p.minute;
    case 'second': return p.second;
    case 'weekday': return isoWeekday(new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay());
    }
}

/** Rows for an extractor available over `date|datetime` (year/month/day/weekday). */
function dateOrDatetimeExtractor(part: 'year' | 'month' | 'day' | 'weekday'): FunctionSignature[] {
    return [
        { params: ['date'], returns: 'number', impl: (v) => dateComponent(v[0] as number, part) },
        { params: ['datetime'], returns: 'number', requiresWallClockOperand: true, impl: (v) => datetimeComponent(v[0], part) },
    ];
}

/** Rows for an extractor available over `time|datetime` (hour/minute/second). */
function timeOrDatetimeExtractor(part: 'hour' | 'minute' | 'second'): FunctionSignature[] {
    return [
        { params: ['time'], returns: 'number', impl: (v) => timeComponent(v[0] as number, part) },
        { params: ['datetime'], returns: 'number', requiresWallClockOperand: true, impl: (v) => datetimeComponent(v[0], part) },
    ];
}

/** The unary dimension-preserving scalar `abs`/`ceil`/`floor`/`round` — one permissive signature
 *  (arity 1; result type = the argument's type via `joinTypes`; numeric impl). */
function dimensionPreservingUnary(fn: (n: number) => number): FunctionSignature[] {
    const impl = (v: readonly unknown[]): unknown => (v[0] == null ? null : fn(v[0] as number));
    return [{ params: ['number'], returns: 'number', dimensionPreserving: true, impl }];
}

/** The variadic dimension-preserving scalar `min`/`max` — one permissive signature (arity ≥ 1;
 *  result type = the common argument type via `joinTypes`; numeric impl over the non-null values). */
function dimensionPreservingVariadic(fn: (...n: number[]) => number): FunctionSignature[] {
    const impl = (v: readonly unknown[]): unknown => {
        const nums = v.filter((x): x is number => x != null);
        return nums.length > 0 ? fn(...nums) : null;
    };
    return [{ params: ['number'], variadic: 'number', returns: 'number', dimensionPreserving: true, impl }];
}

// ============================================================================
// CONSTRUCTOR / CLOCK IMPLS
// ============================================================================

/** `date(year, month, day)` → UTC-midnight epoch (the `date` engine form); invalid → null.
 *  Builds a zero-padded ISO string through the single `dateToEpoch` canonicalizer rather than
 *  `Date.UTC(y,…)` — `Date.UTC` maps a 2-digit year `0..99` into `1900..1999` (the exact footgun
 *  `isValidCalendarDate` documents), so `date(50, 1, 1)` must yield year 0050, not 1950. */
function dateConstructor(v: readonly unknown[]): unknown {
    const y = asNum(v[0]), mo = asNum(v[1]), d = asNum(v[2]);
    if (y === null || mo === null || d === null || y < 0 || !isValidCalendarDate(y, mo, d)) return null;
    const iso = `${String(y).padStart(4, '0')}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    return dateToEpoch(iso);
}

/** `time(h, m, s[, ms])` → milliseconds-of-day (the `time` engine form); invalid → null. */
function timeConstructor(v: readonly unknown[]): unknown {
    const h = asNum(v[0]), mi = asNum(v[1]), s = asNum(v[2]);
    const ms = v.length > 3 ? asNum(v[3]) : 0;
    if (h === null || mi === null || s === null || ms === null || !isValidTimeOfDay(h, mi, s) || ms < 0 || ms > 999) return null;
    return ((h * 60 + mi) * 60 + s) * 1000 + ms;
}

/** `datetime(date, time)` → instant, resolved in the tenant zone via the injected resolver; no zone → null. */
function datetimeConstructor(v: readonly unknown[], ctx: ExecutionContext): unknown {
    const dateEpoch = asNum(v[0]), timeMs = asNum(v[1]);
    if (dateEpoch === null || timeMs === null || !ctx.resolveDatetime) return null;
    const iso = epochToISODate(dateEpoch);      // 'YYYY-MM-DDT00:00:00.000Z'
    const timeStr = msOfDayToTimeString(timeMs); // 'HH:mm:ss[.fff]'
    if (iso === null || timeStr === null) return null;
    const wallClock = `${iso.slice(0, 10)}T${timeStr}`;
    const zone = ctx.tenantZone ? ctx.tenantZone() : null;
    if (!zone) return null; // no zone → null (fail-closed)
    return ctx.resolveDatetime(`${wallClock}[${zone}]`);
}

/** `period(Y, M, W, D)` → canonical period string via the injected resolver; malformed → null.
 *  ISO-8601 puts the sign on the WHOLE span (`-P1Y`), not per component, so a uniformly-negative
 *  period is emitted as `-P…` with absolute components; a mixed-sign request (`period(1,0,0,-1)`)
 *  has no single-sign ISO form → `null` (fail-closed, genuinely ambiguous). */
function periodConstructor(v: readonly unknown[], ctx: ExecutionContext): unknown {
    const comps: Array<[number, string]> = [[asNum(v[0]) ?? NaN, 'Y'], [asNum(v[1]) ?? NaN, 'M'], [asNum(v[2]) ?? NaN, 'W'], [asNum(v[3]) ?? NaN, 'D']];
    if (comps.some(([n]) => Number.isNaN(n))) return null;
    const anyNeg = comps.some(([n]) => n < 0);
    const anyPos = comps.some(([n]) => n > 0);
    if (anyNeg && anyPos) return null; // mixed sign — no single ISO period
    const body = comps.filter(([n]) => n !== 0).map(([n, u]) => `${Math.abs(n)}${u}`).join('');
    const raw = body === '' ? 'P0D' : `${anyNeg ? '-' : ''}P${body}`;
    return ctx.resolvePeriod ? ctx.resolvePeriod(raw) : raw; // canonicalize (P0Y1M0D → P1M)
}

/** `duration(days, hours, minutes, seconds)` → milliseconds (the `duration` engine form). */
function durationConstructor(v: readonly unknown[]): unknown {
    const d = asNum(v[0]), h = asNum(v[1]), mi = asNum(v[2]), s = asNum(v[3]);
    if (d === null || h === null || mi === null || s === null) return null;
    return (((d * 24 + h) * 60 + mi) * 60 + s) * 1000;
}

/**
 * `now()` → the clock instant. Missing clock (computed context) → loud eval error (defense in depth).
 * `now(zone)` is the same instant, and throws when `zone` is no zone (an instant is zoneless, so the
 * zone matters only to what reads its wall-clock, but a call naming a bad zone must still refuse).
 */
function nowImpl(v: readonly unknown[], ctx: ExecutionContext): unknown {
    if (!ctx.clock) throw new Error('now() is only available in checks (no clock in this evaluation context)');
    if (v.length > 0) wallClockOfClock(ctx, v[0]);
    return ctx.clock();
}

/** `today()` / `today(zone)` → calendar day of the clock in that zone (UTC-midnight epoch). No zone/seam → null (fail-closed). */
function todayImpl(v: readonly unknown[], ctx: ExecutionContext): unknown {
    if (!ctx.clock) throw new Error('today() is only available in checks (no clock in this evaluation context)');
    const wc = wallClockOfClock(ctx, ...v);
    const p = parseWallClockParts(wc);
    return p ? Date.UTC(p.year, p.month - 1, p.day) : null;
}

/**
 * `contains(set, value)` — whether an `enum[]` value holds `value`. An absent set or an
 * absent value is `null`, not `false`: "no plan" is not "a plan that allows nothing", and a check
 * reading it says which it means (`contains(…) != true` refuses both).
 */
function containsImpl(v: readonly unknown[]): boolean | null {
    const [set, value] = v;
    if (!Array.isArray(set) || value == null) return null;
    return set.includes(value);
}

/** The id an element of a list names: an id itself, or a row with one. A row to create names none. */
function idOfElement(element: unknown): unknown {
    return typeof element === 'object' && element !== null ? ownValue(element as Record<string, unknown>, 'id') : element;
}

/**
 * `removes(before, after)` — whether `before` holds an element `after` does not. Membership,
 * so adding to a list or reordering it removes nothing, which `!=` over the two lists cannot say. With
 * no `before` there is nothing to remove, which answers `null`; a `before` whose `after` is absent lost
 * every element, because a write that states `null` for a list clears it.
 */
function removesImpl(v: readonly unknown[]): boolean | null {
    const [before, after] = v;
    if (!Array.isArray(before)) return null;
    const kept = new Set(Array.isArray(after) ? after.map(idOfElement) : []);
    return before.some((element) => !kept.has(idOfElement(element)));
}

// ============================================================================
// THE REGISTRY
// ============================================================================

// field-type:concrete-begin — each overload signature names its OWN concrete param/return types
// (`date(datetime) → date`, `datetime(date, time) → datetime`). These are atomic function-contract
// declarations, not re-keyable temporal-family dispatch; no registry metadatum replaces one
// overload's types, so the census treats this block as canonical.
export const FUNCTION_REGISTRY: FunctionRegistry = new Map<string, readonly FunctionSignature[]>([
    // Dimension-preserving numeric scalars (folded in from the former runtime switch).
    ['abs', dimensionPreservingUnary(Math.abs)],
    ['ceil', dimensionPreservingUnary(Math.ceil)],
    ['floor', dimensionPreservingUnary(Math.floor)],
    ['round', dimensionPreservingUnary(Math.round)],
    ['min', dimensionPreservingVariadic(Math.min)],
    ['max', dimensionPreservingVariadic(Math.max)],

    // Clock (checks-only).
    ['now', [
        { params: [], returns: 'datetime', requiresClock: true, impl: nowImpl },
        { params: ['string'], returns: 'datetime', requiresClock: true, impl: nowImpl },
    ]],
    ['today', [
        { params: [], returns: 'date', requiresClock: true, impl: todayImpl },
        { params: ['string'], returns: 'date', requiresClock: true, impl: todayImpl },
    ]],

    // Component extractors.
    ['year', dateOrDatetimeExtractor('year')],
    ['month', dateOrDatetimeExtractor('month')],
    ['day', dateOrDatetimeExtractor('day')],
    ['weekday', dateOrDatetimeExtractor('weekday')],
    ['hour', timeOrDatetimeExtractor('hour')],
    ['minute', timeOrDatetimeExtractor('minute')],
    ['second', timeOrDatetimeExtractor('second')],

    // Casts + constructors (overloaded by arity/type).
    ['date', [
        { params: ['datetime'], returns: 'date', requiresWallClockOperand: true, impl: (v): number | null => {
            const p = parseWallClockParts(v[0]);
            return p ? dateToEpoch(`${String(p.year).padStart(4, '0')}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`) : null;
        } },
        { params: ['number', 'number', 'number'], returns: 'date', impl: dateConstructor },
    ]],
    ['time', [
        { params: ['datetime'], returns: 'time', requiresWallClockOperand: true, impl: (v): number | null => {
            const p = parseWallClockParts(v[0]);
            return p ? (((p.hour * 60 + p.minute) * 60 + p.second) * 1000 + p.ms) : null;
        } },
        { params: ['number', 'number', 'number'], returns: 'time', impl: timeConstructor },
        { params: ['number', 'number', 'number', 'number'], returns: 'time', impl: timeConstructor },
    ]],
    ['datetime', [{ params: ['date', 'time'], returns: 'datetime', impl: datetimeConstructor }]],
    ['period', [{ params: ['number', 'number', 'number', 'number'], returns: 'period', impl: periodConstructor }]],
    ['duration', [{ params: ['number', 'number', 'number', 'number'], returns: 'duration', impl: durationConstructor }]],

    // Set membership — the one operation on an `enum[]` value.
    ['contains', [{ params: ['string-set', 'string'], returns: 'boolean', impl: containsImpl }]],

    // List removal — what a default consent on a `reference[]` asks.
    ['removes', [{ params: ['reference-list', 'reference-list'], returns: 'boolean', impl: removesImpl }]],
]);
// field-type:concrete-end

// ============================================================================
// OVERLOAD RESOLUTION
// ============================================================================

/** True iff a call of `argCount` arguments satisfies `sig`'s arity (fixed, or ≥fixed when variadic). */
function arityMatches(sig: FunctionSignature, argCount: number): boolean {
    return sig.variadic !== undefined ? argCount >= sig.params.length : argCount === sig.params.length;
}

/**
 * True iff `argTypes` match `sig`. A **dimension-preserving** scalar matches on ARITY ALONE
 * (its element type is polymorphic — `joinTypes` decides the result in `inferCall`). Every other
 * (typed) function matches STRICTLY by exact parameter types — an `unknown` argument does NOT
 * wildcard-bind a typed overload, so `hour(<unresolvable>)` fails to resolve (→ a loud publish
 * error) instead of silently binding the `time` row and flooring a datetime instant at runtime.
 */
function typesMatch(sig: FunctionSignature, argTypes: readonly ExpressionType[]): boolean {
    if (!arityMatches(sig, argTypes.length)) return false;
    if (sig.dimensionPreserving) return true;
    for (let i = 0; i < argTypes.length; i++) {
        const expected = i < sig.params.length ? sig.params[i] : sig.variadic;
        if (expected === undefined) return false; // more args than params on a non-variadic sig
        if (argTypes[i] !== expected) return false;
    }
    return true;
}

export type SignatureResolution =
    | { readonly kind: 'ok'; readonly signature: FunctionSignature }
    | { readonly kind: 'unknown-function' }
    | { readonly kind: 'no-overload' };

/**
 * Resolve `(name, argTypes)` to its signature at PUBLISH time (has the inferred arg types).
 * `unknown-function` and `no-overload` are LOUD publish errors — this closes the former
 * fail-late gap where an unknown call typed to `unknown` and only threw at evaluation.
 */
export function resolveSignature(name: string, argTypes: readonly ExpressionType[]): SignatureResolution {
    const sigs = FUNCTION_REGISTRY.get(name);
    if (!sigs) return { kind: 'unknown-function' };
    const match = sigs.find(sig => typesMatch(sig, argTypes));
    return match ? { kind: 'ok', signature: match } : { kind: 'no-overload' };
}

/**
 * Resolve to the impl at RUNTIME (type-blind). Disambiguates by `(arity, wallClockOperand)` — the
 * single bit stamped on the {@link CallNode} by the publish rewrite (§`wallClockOperand`). When
 * rows still tie (the dimension-preserving scalars), their impls are identical, so the first match
 * is correct. Absent match (an unknown call that somehow reached runtime) → `undefined` → the
 * compiler throws, but publish already rejected it.
 */
export function resolveRuntimeSignature(node: CallNode, argCount: number): FunctionSignature | undefined {
    const sigs = FUNCTION_REGISTRY.get(node.callee);
    if (!sigs) return undefined;
    const byArity = sigs.filter(sig => arityMatches(sig, argCount));
    if (byArity.length <= 1) return byArity[0];
    const wall = node.wallClockOperand === true;
    return byArity.find(sig => (sig.requiresWallClockOperand ?? false) === wall) ?? byArity[0];
}

/**
 * The AST shapes a `requiresWallClockOperand` datetime argument may take. `written.<field>` is
 * the written record's own field, read inside a lookup's filter: it is lifted out of the aggregation and
 * evaluated against the written record, where it is an `Identifier`.
 */
export function isWallClockRecoverableOperand(arg: ExpressionAST): boolean {
    return arg.type === 'Identifier'
        || (arg.type === 'Member' && arg.object.type === 'Identifier' && arg.object.name === WRITTEN_ROOT)
        || arg.type === 'DatetimeLiteral'
        || (arg.type === 'Call' && arg.callee === 'now' && arg.args.length <= 1);
}
