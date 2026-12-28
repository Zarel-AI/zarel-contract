// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Static temporal type inference + date-literal rewrite.
 *
 * The expression validator historically did NO operand type-checking. This module
 * adds a genuine `ExpressionType` inference pass that enforces the temporal algebra
 * — dates form an affine space over durations; durations a module over numbers:
 *
 *   date − date → duration     date ± duration → date     duration ± duration → duration
 *   number·duration → duration duration·number → duration duration/number → duration
 *   duration/duration → number −duration → duration
 *   date ⋛ date → bool         duration ⋛ duration → bool
 *
 * Everything else with a `date`/`duration` operand is a publish-time type error.
 *
 * **Date literals**: the same walk also REWRITES the AST. In a binary op,
 * a strict-ISO string literal whose sibling resolves to `date` is promoted to a
 * `DateLiteralNode` carrying its UTC-ms epoch (via the ONE canonicalizer,
 * `temporal.ts:dateToEpoch`). The algebra above then decides legality unchanged
 * (so `date + 'iso'` → `date + date` → error). A string literal in any other
 * position keeps its `string` type (`status == '2020-01-01'` stays string
 * equality). Aggregation sub-expressions are left verbatim (collection scope).
 *
 * Two invariants keep it safe to introduce into a previously-untyped engine:
 *  - FAIL-CLOSED: a provably illegal temporal op yields an error → publish rejected.
 *  - NON-REGRESSIVE: an expression with no temporal operand, OR any operand whose
 *    type is `unknown` (indeterminable — e.g. a `null` literal in an
 *    `end_date == null` guard), is NEVER rejected. Only fully-determined temporal
 *    violations are errors.
 */
import type { TemporalFieldTypeName, TemporalDimension, NamesWithArithmetic } from '@zarel-ai/contract-model/field-types';
import { metas, namesWhere, get } from '@zarel-ai/contract-model/field-types';
import {
    STRICT_ISO_RE,
    STRICT_DATE_RE,
    STRICT_DATETIME_RE,
    STRICT_TIME_RE,
    STRICT_PERIOD_RE,
    isValidCalendarDate,
    isValidTimeOfDay,
    timeToMsOfDay,
} from '@zarel-ai/core';
import type {
    ExpressionAST,
    IdentifierNode,
    MemberNode,
    BinaryOperator,
    AggregationNode,
    AggregationFunction,
    CalendarOpNode,
    CallNode,
} from '@zarel-ai/expression-core';
import { anyNode } from '@zarel-ai/expression-core';
import { resolveSignature, isWallClockRecoverableOperand } from './function-registry.js';
import { dateToEpoch } from './temporal.js';

// The temporal members derive from the single field-type registry
// (`TemporalFieldTypeName` = date|datetime|time|period|duration) rather than being
// re-enumerated inline; `number`/`string`/`boolean` are the expression scalar-collapse
// targets and `unknown` is expression-only (neither is drawn from the registry).
//
// The money member derives the same way, and it is the correction of a real defect: this union
// used to have none, and `fieldTypeToExpressionType` collapsed `currency` to `'number'`. The type
// system therefore ASSERTED that money is a number while the evaluator — which sees the stored
// `{ amount, currency_code }` object — refused every operation on one. A contract multiplying a
// `currency` field published clean and then failed closed on every governed write it gated.
//
// `string-set` is the type of an `enum[]` value: a list drawn from a closed vocabulary. It
// takes part in no operator — a set is not a number, not text and not a boolean, and `==` on two
// lists would compare references — and is read by exactly one thing, `contains(set, value)` in the
// function registry. It used to be `unknown`, which let nothing type-check a set and nothing test
// membership in one.
export type ExpressionType =
    TemporalFieldTypeName | NamesWithArithmetic<'coded-amount'> | 'string-set' | 'reference-list' | 'structured'
    | 'number' | 'string' | 'boolean' | 'unknown';

/** The expression type of an `enum[]` value. */
export const STRING_SET: ExpressionType = 'string-set';

/**
 * The expression type of a `reference[]` value: an ordered list of record ids. It equals
 * another list element by element, in order, and is compared with nothing else.
 */
export const REFERENCE_LIST: ExpressionType = 'reference-list';

/**
 * The expression type of an `address` or a `geolocation` value: an object whose equality
 * the grammar does not define, so it is compared only with `null`.
 */
export const STRUCTURED: ExpressionType = 'structured';

/**
 * Where an expression is authored. The checks-only clock gate rejects
 * `now()`/`today()` under `'computed'` and admits them under `'check'`. Threaded through the ONE
 * type walk so the gate has a single decision point.
 */
export type ExpressionSurface = 'computed' | 'check';

/**
 * The type-resolution context passed to the pass. `resolve` types
 * a leaf field reference (identifier / navigation path) in THIS scope;
 * `collectionScope` yields the child scope of an aggregation's collection target
 * entity (recursive → nested aggregations), or `null` when the collection is not
 * resolvable (→ the aggregation stays `unknown`, verbatim). DI over ambient: the
 * entity-aware layer (`buildTypeScope`) constructs the tree; `type-inference` stays
 * ignorant of the entity-catalog representation.
 */
export interface TypeScope {
    resolve(node: IdentifierNode | MemberNode): ExpressionType;
    collectionScope(agg: AggregationNode): TypeScope | null;
}

/** Map a declared contract field `type` to its expression result type. */
export function fieldTypeToExpressionType(fieldType: string): ExpressionType {
    // Asked of the registry rather than matched as a literal, so a future coded-amount type
    // participates in the algebra below the day it declares its `arithmetic` kind.
    if (fieldType === MONEY_TYPE) return MONEY_TYPE;
    switch (fieldType) {
    case 'date': return 'date';
    case 'datetime': return 'datetime';
    case 'time': return 'time';
    case 'period': return 'period';
    case 'duration': return 'duration';
    case 'number': return 'number';
    case 'string':
    case 'markdown':
    case 'enum': return 'string';
    case 'boolean': return 'boolean';
    case 'enum[]': return STRING_SET;
    case 'reference[]': return REFERENCE_LIST;
    case 'address':
    case 'geolocation': return STRUCTURED;
    default: return 'unknown'; // reference, …
    }
}

// The temporal algebra below dispatches on the field-type registry's
// temporal DIMENSION (instant/time-of-day/span/calendar-span) instead of re-enumerating the
// concrete type names inline. These lookups are built ONCE from the single registry, so adding a
// future temporal type makes it participate in the algebra with no edit here (the Open/Closed win).
const TEMPORAL_DIMENSION: ReadonlyMap<ExpressionType, TemporalDimension> = new Map(
    metas().flatMap((d) => (d.temporal === null ? [] : [[d.name as ExpressionType, d.temporal] as const])),
);

/**
 * The unique field type whose temporal dimension is `span` — the result of an instant/time
 * difference (`date − date`, `datetime − datetime`, `time − time`). Derived from the registry (not
 * hardcoded) and asserted unique at load: a second span type would make "the difference of two
 * instants" ambiguous, so fail closed rather than silently pick one.
 */
const SPAN_TYPE: ExpressionType = ((): ExpressionType => {
    const spans = namesWhere((d) => d.temporal === 'span');
    if (spans.length !== 1) {
        throw new Error(`type-inference: expected exactly one 'span' field type in the registry, found ${spans.length} (${spans.join(', ')})`);
    }
    return spans[0] as ExpressionType;
})();

/**
 * The unique field type whose arithmetic kind is `coded-amount` — a magnitude carrying a unit.
 * Derived from the registry and asserted unique at load, exactly like {@link SPAN_TYPE}: a second
 * coded-amount type would make "what does `money + money` yield" ambiguous, and the honest answer
 * to an ambiguous algebra is to refuse to load rather than to pick one.
 */
const MONEY_TYPE: ExpressionType = ((): ExpressionType => {
    const coded = namesWhere((d) => d.arithmetic === 'coded-amount');
    if (coded.length !== 1) {
        throw new Error(`type-inference: expected exactly one 'coded-amount' field type in the registry, found ${coded.length} (${coded.join(', ')})`);
    }
    return coded[0] as ExpressionType;
})();

/**
 * True for the coded-magnitude expression type. Exported so a consumer asks the CLASSIFICATION
 * rather than naming the type — `isTemporalSQLEmittable` named `'currency'` as a literal, which is
 * the pattern the registry metadatum exists to retire: a second coded type would be judged
 * SQL-emittable and its jsonb value cast to `::numeric`.
 */
export const isCodedMagnitudeType = (t: ExpressionType): boolean => t === MONEY_TYPE;

/** The temporal dimension of an expression type, or `undefined` for the non-temporal ones
 *  (`number`/`string`/`boolean`/`unknown`). */
const dimensionOf = (t: ExpressionType): TemporalDimension | undefined => TEMPORAL_DIMENSION.get(t);

/**
 * EXPORTED for `expression-validator.ts`'s bare-literal exemption. One authority,
 * asked twice: the set is derived from `namesWhere` above, so a temporal type added to the
 * vocabulary is temporal for the promotion walk and for the exemption on the same day.
 */
export const isTemporal = (t: ExpressionType): t is TemporalFieldTypeName => TEMPORAL_DIMENSION.has(t);

/** An instant-dimension type (`date`/`datetime`) — the affine "anchor" of calendar arithmetic. */
const isAnchor = (t: ExpressionType): boolean => dimensionOf(t) === 'instant';

/**
 * Canonicalize a strict-ISO string literal to a UTC-ms epoch, or `null` if it is
 * NOT a real calendar date. `Y-M-D` components are validated via the shared
 * {@link isValidCalendarDate} (arithmetic — rejects the `2026-02-30` roll-over
 * footgun); the epoch itself comes from the single canonicalizer `dateToEpoch`
 * (no second coercion), which also rejects an invalid TIME part (hour 25 →
 * NaN → null). The regex + calendar check live in `iso-format.ts`, shared with the
 * write-normalizer so there is exactly one date parser.
 */
function strictIsoEpoch(value: string): number | null {
    const m = STRICT_ISO_RE.exec(value);
    if (!m) return null;
    if (!isValidCalendarDate(Number(m[1]), Number(m[2]), Number(m[3]))) return null; // e.g. 2026-02-30, 2026-13-01
    return dateToEpoch(value); // time/offset validity via the one canonicalizer
}

/** The common type of a set of operands: the shared type if all agree, else `unknown`. Types the
 *  dimension-preserving scalars (`abs/ceil/floor/round/min/max`) — the former `Call` behavior. */
function joinTypes(types: readonly ExpressionType[]): ExpressionType {
    if (types.length === 0) return 'unknown';
    return types.every(t => t === types[0]) ? types[0] : 'unknown';
}
const ARITHMETIC = new Set<BinaryOperator>(['+', '-', '*', '/', '%']);
const COMPARISON = new Set<BinaryOperator>(['==', '!=', '<', '<=', '>', '>=']);

/**
 * `mixedTemporal` — the node's type is `unknown` BECAUSE two operands of one choice differ and one is
 * temporal (`done ? spent_on : 'n/a'`): at run time it may hold a `date`'s number, which no type here
 * can say. Read by the one place that would join it to a text, which refuses it.
 */
interface Typed { readonly type: ExpressionType; readonly node: ExpressionAST; readonly mixedTemporal?: true }

/**
 * The SINGLE temporal type + rewrite walk. Types every node,
 * enforces the algebra, and rewrites promotable date literals to `DateLiteralNode`.
 * `errors` collects publish-time type violations; a caller that only wants the type
 * passes a throwaway array (see {@link inferExpressionType}). This is the one
 * implementation shared by {@link analyzeTemporalExpression} and
 * {@link inferExpressionType} — there is no second node-type recognizer.
 */
function inferTyped(node: ExpressionAST, scope: TypeScope, errors: string[], surface: ExpressionSurface): Typed {
    switch (node.type) {
    case 'Literal':
        // A quoted value is a plain literal — a `'2026-01-01'` is a STRING here;
        // it only becomes a `date` via context-gated promotion at a Binary (below).
        // `null` is indeterminable → the `x == null` guard stays permissive.
        if (node.value === null) return { type: 'unknown', node };
        return {
            type: typeof node.value === 'number' ? 'number'
                : typeof node.value === 'string' ? 'string' : 'boolean',
            node,
        };
    case 'DateLiteral':
        // Only present if the pass is re-run on an already-rewritten AST; a
        // promoted temporal literal is a `date`.
        return { type: 'date', node };
    case 'DatetimeLiteral':
        // A promoted zoned-datetime literal. Typed `datetime`; the instant
        // is resolved at runtime via the injected `ZoneResolver` (not here — the pass
        // is L1-pure and holds no resolver).
        return { type: 'datetime', node };
    case 'TimeLiteral':
        // A promoted time-of-day literal. Typed `time`; zoneless, so the pure
        // pass already resolved its milliseconds-of-day.
        return { type: 'time', node };
    case 'PeriodLiteral':
        // A promoted calendar-period literal. Typed `period`; canonicalized at runtime.
        return { type: 'period', node };
    case 'CalendarOp':
        // A rewritten calendar-arithmetic node. Its result type is the left operand's
        // kind (date±period→date, datetime±period→datetime, period±period→period).
        return { type: node.leftKind, node };
    case 'TemporalText':
        // Produced by the rewrite below, never by the parser; typed as the text it is.
        return { type: 'string', node };
    case 'Identifier':
    case 'Member':
        return { type: scope.resolve(node), node };
    case 'Aggregation': {
        // Infer the inner expression/filter in the COLLECTION scope
        // (child TypeScope of the aggregation's target entity), enforcing the
        // algebra + promoting date literals there exactly as elsewhere, then
        // type the result by (fn, innerType). An unresolvable collection →
        // `unknown`, verbatim (non-regressive).
        const child = scope.collectionScope(node);
        if (!child) return { type: 'unknown', node };
        const expr = node.expression ? inferTyped(node.expression, child, errors, surface) : undefined;
        const filter = node.filter ? inferTyped(node.filter, child, errors, surface) : undefined;
        // A row's datetime is canonicalized to an instant and its stored text is not kept, so joined to a text
        // it would read `null` on every row: refused here, where the row's scope is known.
        if ([expr?.node, filter?.node].some((n) => n !== undefined && anyNode(n, (m) => m.type === 'TemporalText' && m.form === 'zoned' && m.operand.type === 'Identifier'))) {
            errors.push('a datetime field of an aggregated row cannot be joined to a text: the row keeps its instant and not its stored text');
        }
        const rebuilt: AggregationNode = {
            ...node,
            expression: expr?.node ?? node.expression,
            filter: filter?.node ?? node.filter,
        };
        return { type: aggregationResultType(node.fn, expr?.type, errors), node: rebuilt };
    }
    case 'Call':
        return inferCall(node, scope, errors, surface);
    case 'Conditional': {
        const test = inferTyped(node.test, scope, errors, surface);
        const c = inferTyped(node.consequent, scope, errors, surface);
        const a = inferTyped(node.alternate, scope, errors, surface);
        const rebuilt: ExpressionAST = { type: 'Conditional', test: test.node, consequent: c.node, alternate: a.node };
        // Two branches of one type are that type, unless one of them is itself a choice that could not say what it holds.
        const mixed = mixesTemporal(c, a) ? { mixedTemporal: true as const } : {};
        return c.type === a.type ? { type: c.type, node: rebuilt, ...mixed } : { type: 'unknown', node: rebuilt, ...mixed };
    }
    case 'Unary': {
        const operand = inferTyped(node.operand, scope, errors, surface);
        return { type: inferUnary(node.operator, operand.type, errors), node: { type: 'Unary', operator: node.operator, operand: operand.node } };
    }
    case 'Binary':
        return inferBinaryNode(node.operator, node.left, node.right, scope, errors, surface);
    }
}

/**
 * Type a function `Call` through the SINGLE function registry (the same authority the
 * runtime dispatches on). Rewrites (promotes) literal arguments, resolves the overload by
 * `(arity, arg types)`, and enforces the two publish gates:
 *  - **unknown / no-overload → loud publish error** (closing the former fail-late gap);
 *  - **checks-only clock**: a `requiresClock` function under `surface: 'computed'` is rejected;
 *  - **wall-clock operand restriction**: a `requiresWallClockOperand` function's datetime
 *    argument must be a field ref / datetime literal / `now()`.
 * On a wall-clock overload it stamps `wallClockOperand: true` so the type-blind runtime dispatches
 * the datetime (not the date/time) impl.
 */
function inferCall(node: CallNode, scope: TypeScope, errors: string[], surface: ExpressionSurface): Typed {
    const args = node.args.map(a => inferTyped(a, scope, errors, surface));
    let argTypes = args.map(a => a.type);
    let argNodes = args.map(a => a.node);
    let resolution = resolveSignature(node.callee, argTypes);

    // Retry after promoting a strict zoned-datetime STRING literal argument to a `DatetimeLiteral`
    // (a literal operand) — literals are not sibling-promoted in an argument position, so this
    // is the one place a datetime literal becomes typed. Purely additive: only rescues a no-overload.
    if (resolution.kind === 'no-overload') {
        const promoted = args.map(a => promoteTemporalLiteral(a, 'datetime', []) ?? a);
        const retryTypes = promoted.map(a => a.type);
        const retry = resolveSignature(node.callee, retryTypes);
        if (retry.kind === 'ok') {
            argTypes = retryTypes;
            argNodes = promoted.map(a => a.node);
            resolution = retry;
        }
    }

    const rewrite = (extra?: Partial<CallNode>): Typed => ({
        type: resolution.kind === 'ok' ? resolution.signature.returns : 'unknown',
        node: { ...node, args: argNodes, ...extra },
    });

    if (resolution.kind === 'unknown-function') {
        errors.push(`unknown function '${node.callee}'`);
        return { type: 'unknown', node: { ...node, args: argNodes } };
    }
    if (resolution.kind === 'no-overload') {
        errors.push(`no matching overload for ${node.callee}(${argTypes.join(', ')})`);
        return { type: 'unknown', node: { ...node, args: argNodes } };
    }
    const sig = resolution.signature;
    // Dimension-preserving scalars (`abs/ceil/floor/round/min/max`): result type is the COMMON
    // argument type (`joinTypes` — `max(date,date)`→`date`, `abs(duration)`→`duration`), a mixed/
    // `unknown` mix stays `unknown` (permissive, no publish error), exactly like the former arm.
    // No clock/wall-clock gate applies.
    if (sig.dimensionPreserving) {
        // Permissive on argument type — but not over a set, which has no magnitude and no order:
        // `abs(set)` would otherwise type as a set and evaluate `Math.abs` over a list.
        if (argTypes.includes(STRING_SET)) {
            errors.push(`${node.callee}() takes no ${STRING_SET}: a set has no magnitude or order`);
            return { type: 'unknown', node: { ...node, args: argNodes } };
        }
        return { type: joinTypes(argTypes), node: { ...node, args: argNodes } };
    }
    if (sig.requiresClock && surface === 'computed') {
        errors.push(`${node.callee}() is only available in checks, not computed fields`);
        return { type: 'unknown', node: { ...node, args: argNodes } };
    }
    if (sig.requiresWallClockOperand && !isWallClockRecoverableOperand(argNodes[0])) {
        errors.push(`${node.callee}() requires its datetime argument to be a datetime field, a datetime literal, or now()/now(zone) (a computed/nested datetime has no recoverable wall-clock)`);
        return { type: 'unknown', node: { ...node, args: argNodes } };
    }
    return rewrite(sig.requiresWallClockOperand ? { wallClockOperand: true } : undefined);
}

/**
 * Result type of an aggregation by function and (rewritten) inner type.
 * `sum`/`avg` require an ADDITIVE dimension (`sum` also adds money) → `date`/`string`/`boolean` are a
 * loud publish error; `min`/`max` are dimension-preserving (incl. `date` and money);
 * `count` is always a `number`. An indeterminable (`unknown`) inner stays
 * permissive.
 */
function aggregationResultType(fn: AggregationFunction, inner: ExpressionType | undefined, errors: string[]): ExpressionType {
    if (fn === 'count') return 'number';
    if (inner === undefined || inner === 'unknown') return 'unknown';
    const dim = dimensionOf(inner);
    switch (fn) {
    case 'sum':
        // Additive dimensions: a `span` (durations add) and a `calendar-span` (symbolic: P1M + P2M = P3M).
        if (dim === 'span' || dim === 'calendar-span') return inner;
        if (inner === 'number') return 'number';
        // Money adds under the single-currency rule, enforced at evaluation like `±`; `avg` stays refused.
        if (inner === MONEY_TYPE) return inner;
        errors.push(`illegal aggregation: ${fn} of ${inner} (not an additive dimension)`);
        return 'unknown';
    case 'avg':
        // `avg` divides the sum by a count — defined for a uniform `span`, not a non-uniform calendar span.
        if (dim === 'span') return inner;
        if (inner === 'number') return 'number';
        errors.push(`illegal aggregation: ${fn} of ${inner} (not an additive dimension)`);
        return 'unknown';
    case 'min':
    case 'max':
        if (inner === STRING_SET) {
            errors.push(`illegal aggregation: ${fn} of ${STRING_SET} (a set has no order)`);
            return 'unknown';
        }
        // A `calendar-span` (period) has no total order → a loud publish error (not silent unknown).
        if (dim === 'calendar-span') {
            errors.push(`illegal aggregation: ${fn} of period (a calendar span has no total order)`);
            return 'unknown';
        }
        // Total-ordered: `number`, every temporal (the calendar span already returned above), and
        // money, whose rows the algebra orders and refuses across two codes.
        return (inner === 'number' || inner === MONEY_TYPE || isTemporal(inner)) ? inner : 'unknown';
    }
}

/**
 * Sibling-typed literal promotion (date literals + datetime literals).
 * A string literal opposite a temporal operand is promoted by dispatching on BOTH the
 * literal's FORM and the SIBLING's type:
 *  - a date-only literal opposite `date`/`duration` → `DateLiteralNode` (epoch computed
 *    here — a UTC-midnight day needs no zone, so the pure pass can resolve it);
 *  - a datetime literal opposite `datetime`/`duration` → `DatetimeLiteralNode` carrying
 *    the wall-clock + zone, NOT a resolved epoch (resolving a named-zone instant needs
 *    the `ZoneResolver`, which this L1-pure pass never holds — the runtime resolves it);
 *  - a MISMATCH (datetime literal vs a `date`; date-only vs a `datetime`) is NOT promoted
 *    → stays `string` → the algebra rejects it (`date ⋛ string` / `datetime ⋛ string`).
 * A calendar-invalid literal is a targeted publish error, not a promotion. Only one
 * operand is ever a literal, so `siblingType` is the OTHER operand's (original) type.
 */
function promoteTemporalLiteral(t: Typed, siblingType: ExpressionType, errors: string[]): Typed | null {
    const node = t.node;
    if (node.type !== 'Literal' || typeof node.value !== 'string') return null;
    const value = node.value;

    const dt = STRICT_DATETIME_RE.exec(value);
    if (dt) {
        // A datetime literal only promotes opposite a `datetime` (or a span, for
        // `datetime ± duration`); opposite a `date` it stays a string → mismatch error.
        if (siblingType !== 'datetime' && dimensionOf(siblingType) !== 'span') return null;
        if (!isValidCalendarDate(Number(dt[1]), Number(dt[2]), Number(dt[3]))) {
            errors.push(`invalid datetime literal '${value}'`);
            return { type: 'unknown', node };
        }
        const offset = dt[8];  // 'Z' / ±hh:mm, as written
        const zone = dt[10];   // IANA zone, as written
        if (offset === undefined && zone === undefined) {
            // A datetime LITERAL must carry an explicit zone/offset — resolving a zoneless
            // literal would need the tenant timezone at EVAL time (ambient), a silent-wrong
            // hazard. Fail-closed: require `Z`/±hh:mm or `[America/New_York]`. (A zoneless
            // VALUE is still resolved via the tenant TZ at the WRITE boundary.)
            errors.push(`datetime literal '${value}' requires an explicit zone or offset (e.g. 'Z' or '[America/New_York]')`);
            return { type: 'unknown', node };
        }
        const wallClock = `${dt[1]}-${dt[2]}-${dt[3]}T${dt[4]}:${dt[5]}:${dt[6]}${dt[7] ?? ''}`;
        // BOTH parts, as written: a literal stating an offset AND a zone names the instant
        // the offset picks, which the runtime holds to the zone the way it holds a stored value.
        return {
            type: 'datetime',
            node: {
                type: 'DatetimeLiteral',
                wallClock,
                ...(offset !== undefined ? { offset } : {}),
                ...(zone !== undefined ? { zone } : {}),
            },
        };
    }

    if (STRICT_DATE_RE.test(value)) {
        // A date-only literal only promotes opposite a `date` (or a span); opposite a
        // `datetime` it stays a string → mismatch error.
        if (siblingType !== 'date' && dimensionOf(siblingType) !== 'span') return null;
        const epoch = strictIsoEpoch(value);
        if (epoch === null) {
            errors.push(`invalid date literal '${value}'`);
            return { type: 'unknown', node }; // suppress the generic date⋛string error; the targeted one stands
        }
        return { type: 'date', node: { type: 'DateLiteral', epoch } };
    }

    const tm = STRICT_TIME_RE.exec(value);
    if (tm) {
        // A time-of-day literal only promotes opposite a `time` (there is no legal
        // `time ± duration`, so, unlike date/datetime, `duration` does NOT
        // promote it). Opposite `date`/`datetime`/`duration` it stays a string → the algebra
        // rejects the mismatch (`time ⋛ string`). Zoneless ⇒ the ms-of-day is resolved here.
        if (siblingType !== 'time') return null;
        const h = Number(tm[1]), m = Number(tm[2]), s = Number(tm[3]);
        if (!isValidTimeOfDay(h, m, s)) {
            errors.push(`invalid time literal '${value}'`);
            return { type: 'unknown', node }; // suppress the generic time⋛string error; the targeted one stands
        }
        return { type: 'time', node: { type: 'TimeLiteral', msOfDay: timeToMsOfDay(h, m, s, tm[4] ?? '') } };
    }

    if (STRICT_PERIOD_RE.test(value)) {
        // A calendar-period literal promotes opposite a calendar-span (`period`) or an
        // instant (`date`/`datetime`) operand — its only legal partners. Opposite anything else it
        // stays a string → the algebra rejects the mismatch. Carries the raw literal;
        // canonicalization is a runtime/resolver concern (needs the polyfill, confined to temporal-zones).
        if (dimensionOf(siblingType) !== 'calendar-span' && dimensionOf(siblingType) !== 'instant') return null;
        return { type: 'period', node: { type: 'PeriodLiteral', raw: value } };
    }

    return null; // not a temporal literal → leave as `string`
}

/**
 * Would a WHOLE-EXPRESSION string literal promote to `declared`, if `declared` were the sibling it
 * does not have?
 *
 * `expression-validator.ts` asks this instead of restating the rule. Promotion is SIBLING-gated at
 * a binary operator, so at the top level `'2026-01-01'` types as `string` and the walk cannot tell
 * whether the author wrote the canonical stored form of a date constant. The type the FIELD
 * DECLARES is the sibling it would have had — so the exemption is exactly "promotion opposite that
 * sibling yields that type", per shape, and asking {@link promoteTemporalLiteral} itself is what
 * keeps the two from drifting: a fifth temporal shape, or a changed sibling rule, is answered here
 * on the day it lands.
 *
 * `isTemporal(declared)` was one step too coarse, which is what it cost: it exempted `type: date`
 * computed from `'09:30:00'` (time-of-day promotes opposite `time` and NOTHING else),
 * `type: time` computed from a bare date, `type: date`/`time`/`period` computed from a
 * bare datetime, and `type: duration` — a number-backed field that can never hold a string —
 * computed from ANY temporal-shaped literal at all.
 *
 * ══ ERRORS ARE DISCARDED, AND THAT IS THE NON-REGRESSIVE HALF ══
 *
 * A shape that DOES promote opposite `declared` but is calendar-invalid — `'2026-02-30'` on a
 * `date` field, or a zoneless datetime — answers `unknown` and stays exempt. "This is not a real
 * date" is a different complaint from "this expression cannot yield the declared type"; nothing
 * reports the former at the top level today, and answering the latter in its place would put a
 * misleading clause on a real mistake, which is the one-complaint-per-mistake policy this file
 * states in three other places.
 */
export function bareLiteralPromotesTo(node: ExpressionAST, declared: ExpressionType): boolean {
    const promoted = promoteTemporalLiteral({ type: 'string', node }, declared, []);
    return promoted !== null && (promoted.type === declared || promoted.type === 'unknown');
}

function inferBinaryNode(op: BinaryOperator, leftNode: ExpressionAST, rightNode: ExpressionAST, scope: TypeScope, errors: string[], surface: ExpressionSurface): Typed {
    let left = inferTyped(leftNode, scope, errors, surface);
    let right = inferTyped(rightNode, scope, errors, surface);
    // Promote a strict temporal literal opposite a temporal operand, dispatched on the
    // sibling's ORIGINAL type (only one side is ever a literal → no promotion cascade).
    const lt = left.type;
    const rt = right.type;
    left = promoteTemporalLiteral(left, rt, errors) ?? left;
    right = promoteTemporalLiteral(right, lt, errors) ?? right;
    // Calendar arithmetic (`date/datetime/period ± period`, `−period` handled in inferUnary)
    // is REWRITTEN to a CalendarOpNode — the type-blind numeric compiler cannot evaluate it.
    if (op === '+' || op === '-') {
        const calendar = tryCalendarRewrite(op, left, right, errors);
        if (calendar) return calendar;
    }
    const type = inferBinaryType(op, left.type, right.type, errors);
    // `and`/`or` evaluate to one of their operands, so operands of two types are either of them.
    if ((op === 'and' || op === 'or') && type === 'unknown' && mixesTemporal(left, right)) {
        return { type, node: { type: 'Binary', operator: op, left: left.node, right: right.node }, mixedTemporal: true };
    }
    if (op === '+' && type === 'string') {
        const [leftType, rightType] = [left.type, right.type];
        left = asJoinedText(left, rightType, errors);
        right = asJoinedText(right, leftType, errors);
    }
    return { type, node: { type: 'Binary', operator: op, left: left.node, right: right.node } };
}

/** Two operands of one choice that differ in type, one of them temporal (or itself such a choice). */
const mixesTemporal = (a: Typed, b: Typed): boolean =>
    a.mixedTemporal === true || b.mixedTemporal === true || (a.type !== b.type && (isTemporal(a.type) || isTemporal(b.type)));

/**
 * The operand of a text join (`+` with a `string` operand) as the text a person reads. The engine
 * holds a `date`, `datetime` and `time` as numbers, which the type-blind `+` would join as digits
 * (`'NR-1 ' + spent_on` → `NR-1 1796860800000`); the operand's TYPE, never the look of its value,
 * decides it, so it is wrapped in a {@link TemporalTextNode}. A `duration` is a number and a
 * `period` its canonical text, both as their fields store them, so they are joined as they are.
 * An operand whose type is `unknown` (an unresolved path, a `reference` id) is joined as it is: the
 * type cannot say it is temporal, and refusing every such join would refuse a reference id's text.
 * `other` is the opposite operand's type: only a `string` opposite makes it a text join.
 */
function asJoinedText(operand: Typed, other: ExpressionType, errors: string[]): Typed {
    const module = isTemporal(operand.type) ? get(operand.type) : undefined;
    const form = module?.SqlComparable?.storedForm;
    if (other !== 'string') return operand;
    if (operand.mixedTemporal === true) {
        errors.push('a value that may be a date, datetime or time (the branches differ in type) cannot be joined to a text: give the branches one type, or join each branch to the text');
        return { type: 'string', node: operand.node };
    }
    if (form !== 'plain' && form !== 'zoned' && form !== 'text') return operand;
    if (form === 'zoned' && operand.node.type !== 'Identifier' && operand.node.type !== 'DatetimeLiteral') {
        errors.push('a datetime joined to a text must be a field reference or a datetime literal (a computed/nested datetime has no stored text of its own)');
        return { type: 'string', node: operand.node };
    }
    return { type: 'string', node: { type: 'TemporalText', form, operand: operand.node } };
}

/**
 * If this `+`/`-` is calendar arithmetic (a `period` combined with a `date`/`datetime`/`period`),
 * rewrite it to a {@link CalendarOpNode} and return its `Typed`; otherwise return `null` (fall through
 * to normal typing, which rejects any other `period` mix). The anchor (`date`/`datetime`) is normalized
 * to `left` regardless of syntactic order. `period − date/datetime` is not meaningful → not a calendar op
 * (falls through → reject). A `datetime` anchor MUST be a field reference or a `DatetimeLiteral` (its raw
 * wall-clock+zone must be recoverable) — else a publish error.
 */
function tryCalendarRewrite(op: '+' | '-', left: Typed, right: Typed, errors: string[]): Typed | null {
    const l = left.type, r = right.type;
    const lIsCalendarSpan = dimensionOf(l) === 'calendar-span';
    const rIsCalendarSpan = dimensionOf(r) === 'calendar-span';

    let anchor: Typed | null = null;
    let leftKind: CalendarOpNode['leftKind'];
    let periodNode: ExpressionAST;
    if (lIsCalendarSpan && rIsCalendarSpan) {
        return calendarNode(op, l as CalendarOpNode['leftKind'], left.node, right.node);
    } else if (isAnchor(l) && rIsCalendarSpan) {
        anchor = left; leftKind = l as CalendarOpNode['leftKind']; periodNode = right.node;
    } else if (op === '+' && isAnchor(r) && lIsCalendarSpan) {
        // `period + date/datetime` — commutative; anchor is the right operand.
        anchor = right; leftKind = r as CalendarOpNode['leftKind']; periodNode = left.node;
    } else {
        return null; // not a calendar op (incl. `period − date/datetime`) → normal typing rejects it
    }
    // A `datetime` anchor's raw wall-clock+zone must be recoverable. The
    // datetime anchor is recognized by its zoned comparison descriptor, not the name.
    if (get(leftKind).SqlComparable?.storedForm === 'zoned' && anchor.node.type !== 'Identifier' && anchor.node.type !== 'DatetimeLiteral') {
        errors.push('datetime ± period requires the datetime to be a field reference or a datetime literal (a computed/nested datetime cannot be shifted by a calendar period)');
        return { type: 'unknown', node: anchor.node };
    }
    return calendarNode(op, leftKind, anchor.node, periodNode);
}

function calendarNode(op: '+' | '-', leftKind: CalendarOpNode['leftKind'], left: ExpressionAST, right: ExpressionAST): Typed {
    return { type: leftKind, node: { type: 'CalendarOp', op, leftKind, left, right } };
}

function inferUnary(op: 'not' | '-', t: ExpressionType, errors: string[]): ExpressionType {
    // Asked before `not`, which answers `boolean` for every other operand: a list is truthy even
    // when empty, so `not allowed_environments` would publish and never be true.
    if (t === STRING_SET) {
        errors.push(op === 'not'
            ? `cannot apply \`not\` to a ${STRING_SET}: a list is truthy even when empty — test it with \`contains(set, value)\``
            : `cannot negate a ${STRING_SET} (unary \`-\` requires a number or duration)`);
        return 'unknown';
    }
    // The same for a `reference[]`: `not items` is false for an empty list too.
    if (t === REFERENCE_LIST) {
        errors.push(op === 'not'
            ? `cannot apply \`not\` to a ${REFERENCE_LIST}: a list is truthy even when empty — test it with \`items.count() == 0\``
            : `cannot negate a ${REFERENCE_LIST} (unary \`-\` requires a number or duration)`);
        return 'unknown';
    }
    if (op === 'not') return 'boolean';
    // Numeric negation. A `span` (duration) negates to itself; a number to a number.
    const dim = dimensionOf(t);
    if (dim === 'span') return t;
    if (t === 'number') return 'number';
    if (dim === 'instant' || dim === 'time-of-day') {
        errors.push(`cannot negate a ${t} (unary \`-\` requires a number or duration)`);
        return 'unknown';
    }
    if (dim === 'calendar-span') {
        // Inline unary `−period` is deferred (it needs a calendar rewrite for a rare op);
        // a negative span is authored directly as a negative literal (`-P1M`).
        errors.push('cannot negate a period inline; author a negative period literal (e.g. `-P1M`)');
        return 'unknown';
    }
    return 'unknown'; // unknown/string/boolean → stay permissive (legacy)
}

/**
 * `==`/`!=` with a list or a structured operand: the comparison is TYPED, never left to a
 * runtime that would compare two references. Two lists are equal by value, so `list == list` is a
 * boolean; a list against a known type that is not a list, and a structured value against any
 * known type, is refused. Opposite an indeterminable operand — `null` among them, so
 * `address == null` and `items != null` still guard — nothing is proved, and the runtime refuses
 * what publish could not see. Every other operator reads either type as it always did, as an
 * indeterminable operand.
 */
function inferEqualityOfValues(op: BinaryOperator, l: ExpressionType, r: ExpressionType, errors: string[]): ExpressionType | null {
    const valued = (t: ExpressionType): boolean => t === REFERENCE_LIST || t === STRUCTURED;
    if (!valued(l) && !valued(r)) return null;
    if (op !== '==' && op !== '!=') {
        return inferBinaryType(op, valued(l) ? 'unknown' : l, valued(r) ? 'unknown' : r, errors);
    }
    if (l === 'unknown' || r === 'unknown') return 'boolean';
    if (l === STRUCTURED || r === STRUCTURED) {
        errors.push(`illegal comparison: ${l} ${op} ${r} — an \`address\` or a \`geolocation\` has no defined equality; compare one of its parts, or test it against \`null\``);
        return 'unknown';
    }
    if (l === REFERENCE_LIST && r === REFERENCE_LIST) return 'boolean';
    errors.push(`illegal comparison: ${l} ${op} ${r} — a list equals only another list, element by element and in order`);
    return 'unknown';
}

function inferBinaryType(op: BinaryOperator, l: ExpressionType, r: ExpressionType, errors: string[]): ExpressionType {
    const valued = inferEqualityOfValues(op, l, r, errors);
    if (valued !== null) return valued;
    // A set takes part in no operator, and it is asked FIRST, before the concatenation arm
    // below would answer `"x" + set` as a string. Opposite an indeterminable operand it stays as
    // permissive as every other type, so the `allowed_environments == null` guard keeps publishing.
    if (l === STRING_SET || r === STRING_SET) {
        if (l === 'unknown' || r === 'unknown') return COMPARISON.has(op) ? 'boolean' : 'unknown';
        return rejectSet(op, l, r, errors);
    }
    // String concatenation (`+` with any string operand) is ALWAYS allowed and
    // yields a string — including `"Due: " + date`. Checked first so a temporal
    // operand never turns a pre-existing concat into a type error (non-regression).
    //
    // EXCEPT against a coded amount, and that exception is a publish/evaluate divergence found by
    // `/code-review`: the evaluator refuses `string + coded` (a coded value has no text form inside
    // an expression), so answering `'string'` here published `"Total: " + amount` clean and then
    // threw on every evaluation — denying every write to the entity at a `checks` site. Money reads
    // as text through the field type's `TextRenderable`, at the template layer, not by concatenation.
    if (op === '+' && (l === 'string' || r === 'string') && l !== MONEY_TYPE && r !== MONEY_TYPE) return 'string';
    // Indeterminable operand → cannot prove a violation. Stay permissive.
    if (l === 'unknown' || r === 'unknown') {
        if (COMPARISON.has(op)) return 'boolean';
        return 'unknown';
    }
    // Money has a UNIT, so it has its own algebra — and it is asked BEFORE the legacy arm below,
    // which answers `number` for every arithmetic operation without looking. That arm is exactly
    // how `requested_amount <= account.current_limit * 1.5` published clean against a
    // `currency` field and then failed closed on every write it gated.
    if (l === MONEY_TYPE || r === MONEY_TYPE) return inferMoneyType(op, l, r, errors);
    // No temporal operand → legacy behavior, never an error.
    if (!isTemporal(l) && !isTemporal(r)) {
        if (ARITHMETIC.has(op)) return 'number';
        if (COMPARISON.has(op)) return 'boolean';
        // `and`/`or` evaluate to one of their operands, so two operands of one type yield that type:
        // two booleans a boolean, which is how a computed boolean is written. Operands of two types
        // yield either, so nothing can be proved about the result.
        return l === r ? l : 'unknown';
    }
    // At least one operand is temporal and both types are known → enforce the algebra by DIMENSION.
    // I = instant (date/datetime), T = time-of-day (time), S = span (duration). A `calendar-span`
    // (period) `+`/`-` is intercepted upstream by the calendar rewrite; any period reaching here is
    // an illegal mix and falls through to `reject`.
    const dl = dimensionOf(l);
    const dr = dimensionOf(r);
    switch (op) {
    case '+':
        if (dl === 'instant' && dr === 'span') return l;   // I + S → the instant (date/datetime)
        if (dl === 'span' && dr === 'instant') return r;   // S + I → the instant
        if (dl === 'span' && dr === 'span') return l;       // S + S → span
        return reject(op, l, r, errors);
    case '-':
        if (dl === 'instant' && dr === 'instant' && l === r) return SPAN_TYPE; // I − same-I → span
        if (dl === 'instant' && dr === 'span') return l;                        // I − S → the instant
        if (dl === 'time-of-day' && dr === 'time-of-day') return SPAN_TYPE;     // T − T → span (signed)
        if (dl === 'span' && dr === 'span') return l;                           // S − S → span
        return reject(op, l, r, errors);
    case '*':
        if (dl === 'span' && r === 'number') return l;      // S · number → span
        if (l === 'number' && dr === 'span') return r;      // number · S → span
        return reject(op, l, r, errors);
    case '/':
        if (dl === 'span' && r === 'number') return l;      // S / number → span
        if (dl === 'span' && dr === 'span') return 'number'; // S / S → number
        return reject(op, l, r, errors);
    case '%':
        return reject(op, l, r, errors); // modulo is not part of the temporal algebra
    case '<': case '<=': case '>': case '>=':
    case '==': case '!=':
        // Every legal temporal comparison is same-concrete-type; there is no cross-type temporal
        // order/equality. A `calendar-span` (period) has no total order — only STRUCTURAL equality
        // (`==`/`!=`) is defined; ordered comparison is a publish error.
        if (l === r) {
            if (dl === 'calendar-span') return (op === '==' || op === '!=') ? 'boolean' : reject(op, l, r, errors);
            return 'boolean';
        }
        return reject(op, l, r, errors); // e.g. date ⋛ duration, datetime ⋛ date, time ⋛ date, date ⋛ number
    case 'and': case 'or':
        return reject(op, l, r, errors); // a temporal is not a boolean
    }
}

function rejectSet(op: BinaryOperator, l: ExpressionType, r: ExpressionType, errors: string[]): ExpressionType {
    errors.push(
        `illegal set operation: ${l} ${op} ${r} — a \`${STRING_SET}\` (an \`enum[]\` value) takes part in `
        + 'no operator. Test membership with `contains(set, value)`.',
    );
    return 'unknown';
}

function reject(op: BinaryOperator, l: ExpressionType, r: ExpressionType, errors: string[]): ExpressionType {
    errors.push(`illegal temporal operation: ${l} ${op} ${r}`);
    return 'unknown';
}

/**
 * The money algebra. A coded amount is a magnitude plus the code saying what it is an amount OF, so
 * the legal operations are the ones that leave that code meaningful:
 *
 * | expression | yields |
 * |---|---|
 * | `money · number`, `number · money` | `money` — scaling keeps the unit |
 * | `money / number` | `money` |
 * | `money / money` | `number` — a ratio, the unit cancels |
 * | `money ± money` | `money` |
 * | `money ⋛ money`, `money ==/!= money` | `boolean` |
 *
 * Everything else is a publish error, and the sharpest is `money ⋛ number`: asking whether
 * R$ 1000 exceeds 1000 has no answer, and the demo contract that asked it is what surfaced all of
 * this. Whether two codes AGREE is a property of the stored values, not of the expression, so that
 * half is enforced at evaluation — this half only guarantees the shapes that reach it.
 */
function inferMoneyType(op: BinaryOperator, l: ExpressionType, r: ExpressionType, errors: string[]): ExpressionType {
    const both = l === MONEY_TYPE && r === MONEY_TYPE;
    switch (op) {
    case '*':
        if (both) return rejectMoney(op, l, r, errors); // an amount times an amount is an area, not money
        return r === 'number' || l === 'number' ? MONEY_TYPE : rejectMoney(op, l, r, errors);
    case '/':
        if (both) return 'number';
        return l === MONEY_TYPE && r === 'number' ? MONEY_TYPE : rejectMoney(op, l, r, errors);
    case '+': case '-':
        return both ? MONEY_TYPE : rejectMoney(op, l, r, errors);
    case '%':
        return rejectMoney(op, l, r, errors);
    case '<': case '<=': case '>': case '>=':
    case '==': case '!=':
        return both ? 'boolean' : rejectMoney(op, l, r, errors);
    case 'and': case 'or':
        return rejectMoney(op, l, r, errors); // a magnitude is not a boolean
    }
}

function rejectMoney(op: BinaryOperator, l: ExpressionType, r: ExpressionType, errors: string[]): ExpressionType {
    errors.push(
        `illegal money operation: ${l} ${op} ${r} — a \`${MONEY_TYPE}\` is an amount plus the code `
        + 'saying what it is an amount of. Scale it by a number, or combine it with another '
        + `\`${MONEY_TYPE}\`; comparing one to a bare number has no answer.`,
    );
    return 'unknown';
}

/**
 * Infer types over an expression, enforce the temporal algebra, AND rewrite
 * promotable date literals to `DateLiteralNode`. Returns the (possibly-rewritten)
 * AST, the expression's RESULT type, and any temporal type errors (empty array =
 * valid). Each error is a human-readable message naming the offending operation
 * and operand types.
 *
 * The result `type` is the walk's own answer, handed back rather than re-derived:
 * the declared-versus-inferred check on computed fields needs exactly it,
 * and a second call to {@link inferExpressionType} would be a second walk that can
 * disagree with this one about a promoted literal.
 */
export function analyzeTemporalExpression(ast: ExpressionAST, scope: TypeScope, surface: ExpressionSurface): { ast: ExpressionAST; type: ExpressionType; errors: string[] } {
    const errors: string[] = [];
    const rewritten = inferTyped(ast, scope, errors, surface);
    return { ast: rewritten.node, type: rewritten.type, errors };
}

/**
 * The single per-node temporal type oracle. Returns the `ExpressionType`
 * of `node` in `scope`, discarding the rewrite and any errors. Shares the ONE walk
 * ({@link inferTyped}) with {@link analyzeTemporalExpression}, so the SQL-strategy
 * layer types a node by the exact same rules the validator publishes against (no
 * forked re-derivation). Operates on the already-rewritten stored AST, so a
 * promoted literal is a `DateLiteral` (typed `date`) with no re-promotion needed.
 */
export function inferExpressionType(node: ExpressionAST, scope: TypeScope): ExpressionType {
    // Types an already-rewritten/stored AST for the SQL-strategy layer; the clock gate already ran at
    // publish, so a non-rejecting surface (`'check'`) is passed (it never re-rejects a stored `now()`).
    return inferTyped(node, scope, [], 'check').type;
}
