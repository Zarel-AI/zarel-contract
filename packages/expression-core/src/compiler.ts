// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * AOT Expression Compiler (moved to L0).
 *
 * Compiles an ExpressionAST into an executable closure at schema-load time.
 * Null propagation is baked into compiled closures — no runtime branching overhead.
 *
 * The two things the compiler must consult that are *data* rather than *shape* — the function
 * registry and the field-type temporal classification — arrive as {@link CompilerPorts}, bound
 * once by L1 at composition (see `@zarel-ai/expression-engine`'s `expression-compiler.ts`).
 */

import { ValidationError, ownValue, epochToDateString, msOfDayToTimeString } from '@zarel-ai/core';
import {
    datetimeLiteralText,
    type AggregationFunction,
    type BinaryOperator,
    type CallNode,
    type ExpressionAST,
} from './expression-ast.js';
import {
    assertResolved,
    failClosedBinary,
    failClosedUnary,
    isNullish,
    equalValues,
    strictlyEqual,
    type EvaluationMode,
} from './evaluation-mode.js';
import { magnitudeApplies, applyMagnitude } from './coded-magnitude.js';
import type {
    CompiledExpression,
    CompilerPorts,
    ExecutionContext,
    CodedMagnitude,
} from './ports.js';

/** Compile one node into a closure. Threaded through the node compilers so recursion stays bound. */
type CompileNode = (node: ExpressionAST) => CompiledExpression;

// ============================================================================
// COMPILER
// ============================================================================

/**
 * Build a compiler bound to a set of ports and an evaluation mode.
 *
 * The returned function compiles an AST node into an executable closure: the closure captures
 * the structure at compile time; only data lookup happens at runtime. The ports and the mode are
 * captured here, so a compiled expression never consults them again — which is also why the mode
 * is part of the compiled artefact's identity rather than a per-evaluation argument.
 *
 * `mode` defaults to `'engine'`, so every existing caller keeps exactly today's semantics; the
 * `fail-closed` arms below are additive and reachable only from a site whose profile selects them.
 */
export function createCompiler(ports: CompilerPorts, mode: EvaluationMode = 'engine'): CompileNode {
    const failClosed = mode === 'fail-closed';

    const compileNode: CompileNode = (node) => {
        switch (node.type) {
        case 'Literal':
            return compileLiteral(node.value);
        case 'DateLiteral':
            // A promoted temporal literal is a constant UTC-ms epoch;
            // the sibling `date` field is already epoch-canonicalized → number vs number.
            return () => node.epoch;
        case 'DatetimeLiteral':
            // A promoted zoned-datetime literal resolves to a UTC-ms
            // instant at RUNTIME via the injected ZoneResolver, from its RFC 9557 text (the
            // parse a stored value takes). The sibling `datetime` field is likewise
            // canonicalized to an instant → number vs number.
            return (ctx) => ctx.resolveDatetime ? ctx.resolveDatetime(datetimeLiteralText(node)) : null;
        case 'TimeLiteral':
            // A promoted time-of-day literal is a constant milliseconds-of-day;
            // the sibling `time` field is canonicalized to ms-of-day at the boundary → number
            // vs number. Zoneless, so no resolver (contrast DatetimeLiteral).
            return () => node.msOfDay;
        case 'PeriodLiteral':
            // A promoted calendar-period literal. In a value position (structural
            // `==`) it canonicalizes to its stored form via the injected resolver so it compares
            // equal to a canonical stored `period`; inside a CalendarOp the raw is passed straight
            // to the calendar resolver (which accepts any spelling). Absent resolver → the raw.
            return (ctx) => ctx.resolvePeriod ? ctx.resolvePeriod(node.raw) : node.raw;
        case 'CalendarOp':
            // Calendar arithmetic — routed to the injected CalendarArithmetic
            // resolver, dispatching on the anchor's port-supplied classification.
            return compileCalendarOp(node.op, ports.classifyCalendarAnchor(node.leftKind), node.left, node.right, compileNode);
        case 'TemporalText':
            return compileTemporalText(node.form, node.operand, compileNode);
        case 'Identifier':
            return failClosed ? compileIdentifierStrict(node.name) : compileIdentifier(node.name);
        case 'Member':
            return failClosed
                ? compileMemberStrict(node.object, node.property)
                : compileMember(node.object, node.property, compileNode);
        case 'Binary':
            return failClosed
                ? compileBinaryFailClosed(node.operator, node.left, node.right, compileNode, ports.codedMagnitude)
                : compileBinary(node.operator, node.left, node.right, compileNode, ports.codedMagnitude);
        case 'Unary':
            return failClosed
                ? compileUnaryFailClosed(node.operator, node.operand, compileNode)
                : compileUnary(node.operator, node.operand, compileNode);
        case 'Aggregation':
            // A reverse aggregation reads the rows of ANOTHER entity pointing back at this record,
            // and no `ExecutionContext` serves those: `collection()` answers forward `reference[]`
            // collections only. The computed engine evaluates the one admissible shape as SQL and
            // never reaches here; publish refuses every other placement (`reverseAggregation` in
            // `scope-profile.ts`). Anything still arriving — a contract published before that
            // refusal — throws, so a check fails CLOSED and a computed field reports `failed`,
            // instead of both reading `count()` of an empty collection as a real 0.
            if (node.backRef !== undefined) {
                const text = `${node.via !== undefined ? `${node.via}.` : ''}${node.collection}@${node.backRef}.${node.fn}()`;
                return () => {
                    throw new ValidationError([
                        `Reverse aggregation '${text}' cannot be evaluated in memory — only a computed `
                        + 'field whose whole expression it is resolves one',
                    ]);
                };
            }
            return compileAggregation(node.collection, node.fn, node.expression, node.filter, compileNode, ports.codedMagnitude);
        case 'Call':
            return compileCall(node, compileNode, ports);
        case 'Conditional':
            return compileConditional(node.test, node.consequent, node.alternate, compileNode);
        }
    };
    return compileNode;
}

// ============================================================================
// NODE COMPILERS
// ============================================================================

function compileLiteral(value: number | string | boolean | null): CompiledExpression {
    return () => value;
}

function compileIdentifier(name: string): CompiledExpression {
    return (ctx) => ctx.field(name);
}

function compileMember(object: ExpressionAST, property: string, compileNode: CompileNode): CompiledExpression {
    if (object.type === 'Identifier') {
        // Optimized path: entity.field → resolve + property read
        const entityName = object.name;
        return (ctx) => {
            const record = ctx.resolve(entityName);
            return record != null ? ownValue(record, property) ?? null : null;
        };
    }
    // Publish refuses a member of a computed value at every site, so what is left is a chain: a member
    // of a value (`customer.address.city`), which is the one thing a chain continues through.
    if (object.type !== 'Member') {
        return () => { throw new ValidationError(['Unsupported member of a computed value']); };
    }
    const compiledObj = compileNode(object);
    return (ctx) => {
        const obj = compiledObj(ctx);
        if (obj == null || typeof obj !== 'object') return null;
        return ownValue(obj, property) ?? null;
    };
}

function compileConditional(
    test: ExpressionAST,
    consequent: ExpressionAST,
    alternate: ExpressionAST,
    compileNode: CompileNode,
): CompiledExpression {
    const compiledTest = compileNode(test);
    const compiledConsequent = compileNode(consequent);
    const compiledAlternate = compileNode(alternate);

    return (ctx) => {
        const condition = compiledTest(ctx);
        return condition ? compiledConsequent(ctx) : compiledAlternate(ctx);
    };
}

// ============================================================================
// FAIL-CLOSED NODE COMPILERS
// ============================================================================

/**
 * Strict field resolution: an ABSENT field is a rule error, not `null`.
 *
 * The engine mode reads `ctx.field(name)` and lets `null` propagate, which is right for a computed
 * field. At a rule site it is fail-open: a misspelt field name would silently read `null` and the
 * rule would reach a verdict on data it never saw.
 */
function compileIdentifierStrict(name: string): CompiledExpression {
    return (ctx) => assertResolved(ctx.field(name), `Field '${name}'`);
}

/** Strict `<base>.<field>` resolution — an absent base and an absent field are both errors. */
function compileMemberStrict(object: ExpressionAST, property: string): CompiledExpression {
    if (object.type !== 'Identifier') {
        // The narrow profiles cap member chains at `<base>.<field>`, so this is unreachable through
        // a profiled site. Failing closed rather than guessing keeps that true if the belt moves.
        return () => { throw new ValidationError(['Unsupported member chain at a rule site']); };
    }
    const entityName = object.name;
    return (ctx) => {
        const record = ctx.resolve(entityName);
        if (record == null) {
            throw new ValidationError([`Related entity '${entityName}' not found in context`]);
        }
        const value = ownValue(record, property);
        if (value === undefined) {
            // Message matched to the shipped evaluator verbatim: a check compares `detail` exactly,
            // so an "improved" wording here would read as a behaviour divergence.
            throw new ValidationError([`Field '${property}' not found in entity '${entityName}'`]);
        }
        return value;
    };
}

/**
 * A LENIENT compile of the guarded operand of `== null` / `!= null`.
 *
 * This is the one place the two resolution strictnesses meet. `persisted.x == null` is asked
 * precisely when `x` may be absent, so resolving it strictly would turn the guard into the error it
 * exists to prevent. Everything else in fail-closed mode stays strict.
 */
function compileLenient(node: ExpressionAST, compileNode: CompileNode): CompiledExpression {
    if (node.type === 'Identifier') {
        const name = node.name;
        return (ctx) => ctx.field(name);
    }
    if (node.type === 'Member' && node.object.type === 'Identifier') {
        const entityName = node.object.name;
        const property = node.property;
        return (ctx) => {
            const record = ctx.resolve(entityName);
            return record == null ? undefined : ownValue(record, property);
        };
    }
    return compileNode(node);
}

/**
 * Fail-closed binary compilation.
 *
 * The presence guard is recognised STRUCTURALLY at compile time — a `Literal(null)` sibling of an
 * `==`/`!=` — which is why the parser must keep `null` a literal rather than an identifier, and why
 * member chains must be structural rather than opaque dotted tokens.
 */
function compileBinaryFailClosed(
    operator: BinaryOperator,
    left: ExpressionAST,
    right: ExpressionAST,
    compileNode: CompileNode,
    coded: CodedMagnitude | null,
): CompiledExpression {
    if (operator === '==' || operator === '!=') {
        const leftIsNull = left.type === 'Literal' && left.value === null;
        const rightIsNull = right.type === 'Literal' && right.value === null;
        if (leftIsNull || rightIsNull) {
            const guarded = compileLenient(leftIsNull ? right : left, compileNode);
            return (ctx) => {
                const value = guarded(ctx);
                return operator === '==' ? isNullish(value) : !isNullish(value);
            };
        }
    }

    const compiledLeft = compileNode(left);
    const compiledRight = compileNode(right);

    /*
     * `and`/`or` SHORT-CIRCUIT here, with the same control flow `engine` uses. The two modes now
     * differ ONLY in resolution strictness — `engine` tolerates an
     * absent reference, `fail-closed` treats a reached one as fatal — never in WHICH operands get
     * evaluated. This makes the presence-guard idiom `x == null or <use x>` work at rule sites: the
     * guarded-absent branch is no longer evaluated, so it no longer throws.
     *
     * Strictness on the EVALUATED operand is untouched: `compileNode` compiled each side
     * with the strict identifier/member rules, so a reference that IS reached still fails closed.
     * Only the operand a true short-circuit would SKIP is spared — which is the whole point.
     *
     * This is the change the comment here previously forbade. It is correct now BECAUSE publish-time
     * reference validation landed first: it catches on the skipped branch the unresolvable
     * reference that evaluation will no longer reach (the ordering constraint). Its one
     * frozen-verdict effect is the single flip in `rule-verdicts.json` (`amount == null or amount >
     * 50 @null-field`, false → true).
     */
    if (operator === 'and') {
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            if (!leftValue) return leftValue;
            return compiledRight(ctx);
        };
    }
    if (operator === 'or') {
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            if (leftValue) return leftValue;
            return compiledRight(ctx);
        };
    }

    return (ctx) => failClosedBinary(operator, compiledLeft(ctx), compiledRight(ctx), coded);
}

function compileUnaryFailClosed(
    operator: 'not' | '-',
    operand: ExpressionAST,
    compileNode: CompileNode,
): CompiledExpression {
    const compiled = compileNode(operand);
    return (ctx) => failClosedUnary(operator, compiled(ctx));
}

// ============================================================================
// TEMPORAL TEXT
// ============================================================================

/**
 * Compile a `TemporalTextNode`: the operand of a text join, read as the text its field stores.
 * A `plain` operand holds a UTC-ms epoch and reads as its day; a `text` operand holds
 * milliseconds-of-day and reads as its time; a `zoned` operand's instant discarded its zone, so
 * the RAW stored text is read (the analyze pass guarantees an `Identifier` or `DatetimeLiteral`).
 * Null-propagating, and a value the form cannot render is `null` — never the number.
 */
function compileTemporalText(
    form: 'plain' | 'zoned' | 'text',
    operand: ExpressionAST,
    compileNode: CompileNode,
): CompiledExpression {
    if (form === 'zoned') {
        if (operand.type === 'DatetimeLiteral') return () => datetimeLiteralText(operand);
        if (operand.type === 'Identifier') {
            const { name } = operand;
            return (ctx) => (ctx.rawDatetime ? ctx.rawDatetime(name) : null);
        }
        return () => null;
    }
    const compiled = compileNode(operand);
    const render = form === 'plain' ? epochToDateString : msOfDayToTimeString;
    return (ctx) => {
        const value = compiled(ctx);
        return value == null ? null : render(value);
    };
}

// ============================================================================
// CALENDAR ARITHMETIC
// ============================================================================

/**
 * Compile a `CalendarOpNode`. Dispatches on the anchor's classification — supplied
 * by {@link CompilerPorts.classifyCalendarAnchor}, which L1 derives from the field-type registry
 * rather than from a field-type name — to the injected `CalendarArithmetic`
 * resolver, keeping each kind's engine form (date→epoch, datetime→instant, period→string).
 * Null-propagating; an absent resolver → `null` (fail-safe). For a zoned instant the left is read
 * RAW (the analyze pass guarantees an `Identifier` or `DatetimeLiteral`).
 */
function compileCalendarOp(
    op: '+' | '-',
    anchor: 'calendar-span' | 'plain-instant' | 'zoned-instant',
    left: ExpressionAST,
    right: ExpressionAST,
    compileNode: CompileNode,
): CompiledExpression {
    const sign: 1 | -1 = op === '+' ? 1 : -1;
    const compiledRight = compileNode(right); // period → canonical string

    if (anchor === 'calendar-span') { // period ± period
        const compiledLeft = compileNode(left); // period → canonical string
        return (ctx) => {
            const a = compiledLeft(ctx);
            const b = compiledRight(ctx);
            if (a == null || b == null || !ctx.calendar) return null;
            return ctx.calendar.addPeriods(a as string, b as string, sign);
        };
    }
    if (anchor === 'plain-instant') { // date anchor → UTC-midnight epoch
        const compiledLeft = compileNode(left); // date → UTC-midnight epoch (number)
        return (ctx) => {
            const epoch = compiledLeft(ctx);
            const period = compiledRight(ctx);
            if (epoch == null || period == null || !ctx.calendar) return null;
            return ctx.calendar.addPeriodToDate(epoch as number, period as string, sign);
        };
    }
    // datetime anchor (instant, zoned) — read the RAW wallClock[Zone] (the instant discarded the zone).
    const rawLeft: (ctx: ExecutionContext) => string | null =
        left.type === 'Identifier' ? ((ctx): string | null => (ctx.rawDatetime ? ctx.rawDatetime(left.name) : null))
            : left.type === 'DatetimeLiteral' ? ((): string => datetimeLiteralText(left))
                : ((): null => null);
    return (ctx) => {
        const raw = rawLeft(ctx);
        const period = compiledRight(ctx);
        if (raw == null || period == null || !ctx.calendar) return null;
        return ctx.calendar.addPeriodToDatetime(raw, period as string, sign);
    };
}

// ============================================================================
// OPERATORS
// ============================================================================

function compileBinary(
    operator: BinaryOperator,
    left: ExpressionAST,
    right: ExpressionAST,
    compileNode: CompileNode,
    coded: CodedMagnitude | null,
): CompiledExpression {
    const compiledLeft = compileNode(left);
    const compiledRight = compileNode(right);

    switch (operator) {
    case '+':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            return (leftValue as number) + (rightValue as number);
        };
    case '-':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            return (leftValue as number) - (rightValue as number);
        };
    case '*':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            return (leftValue as number) * (rightValue as number);
        };
    case '/':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            if ((rightValue as number) === 0) return null;
            return (leftValue as number) / (rightValue as number);
        };
    case '%':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            if ((rightValue as number) === 0) return null;
            return (leftValue as number) % (rightValue as number);
        };
    case '==':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            // Two coded values are equal by magnitude AND unit; `===` on two objects compares
            // references and is therefore always false. `magnitudeApplies` refuses a nullish
            // operand, so `x == null` still reaches the identity comparison below — an earlier
            // comment here claimed that of the shape test alone, which was WRONG: that predicate is
            // an OR, so a coded LEFT operand routed `x != null` into the algebra and it came back
            // `null`, which reads as "do not fire" wherever falsy means allow.
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            // Two lists by value, never two objects by reference.
            return equalValues(leftValue, rightValue, strictlyEqual);
        };
    case '!=':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            // Two coded values are equal by magnitude AND unit; `!==` on two objects compares
            // references and is therefore always true. `magnitudeApplies` refuses a nullish
            // operand, so `x != null` still reaches the identity comparison below — see the `==`
            // arm for the fail-open the earlier version of this comment described but did not have.
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            return !equalValues(leftValue, rightValue, strictlyEqual);
        };
    case '<':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            return (leftValue as number) < (rightValue as number);
        };
    case '<=':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            return (leftValue as number) <= (rightValue as number);
        };
    case '>':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            return (leftValue as number) > (rightValue as number);
        };
    case '>=':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            const rightValue = compiledRight(ctx);
            if (leftValue == null || rightValue == null) return null;
            const h = magnitudeApplies(coded, leftValue, rightValue);
            if (h) return applyMagnitude(h, operator, leftValue, rightValue);
            return (leftValue as number) >= (rightValue as number);
        };
    case 'and':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            if (!leftValue) return leftValue;
            return compiledRight(ctx);
        };
    case 'or':
        return (ctx) => {
            const leftValue = compiledLeft(ctx);
            if (leftValue) return leftValue;
            return compiledRight(ctx);
        };
    }
}

function compileUnary(
    operator: 'not' | '-',
    operand: ExpressionAST,
    compileNode: CompileNode,
): CompiledExpression {
    const compiled = compileNode(operand);
    if (operator === '-') {
        return (ctx) => {
            const value = compiled(ctx);
            return value == null ? null : -(value as number);
        };
    }

    return (ctx) => {
        const value = compiled(ctx);
        return !value;
    };
}

// ============================================================================
// AGGREGATIONS
// ============================================================================

function compileAggregation(
    collectionName: string,
    fn: AggregationFunction,
    expression: ExpressionAST | undefined,
    filter: ExpressionAST | undefined,
    compileNode: CompileNode,
    coded: CodedMagnitude | null,
): CompiledExpression {
    const compiledExpr = expression ? compileNode(expression) : undefined;
    const compiledFilter = filter ? compileNode(filter) : undefined;

    return (ctx) => {
        const records = ctx.collection(collectionName);
        if (!records || records.length === 0) {
            return fn === 'count' ? 0 : null;
        }

        let filtered = records;
        if (compiledFilter) {
            filtered = records.filter(record => {
                const subContext = createRecordContext(record, ctx);
                return !!compiledFilter(subContext);
            });
        }

        if (filtered.length === 0) {
            return fn === 'count' ? 0 : null;
        }

        switch (fn) {
        case 'count':
            return filtered.length;
        case 'sum': {
            if (!compiledExpr) return filtered.length;
            // A `period` value is a string — sum it SYMBOLICALLY via the injected calendar
            // resolver (`ctx.calendar.addPeriods`), never numeric `+` (which would string-concat).
            // Numeric dimensions (number/duration) stay numeric. Type inference guarantees a
            // homogeneous column, so at most one branch is exercised.
            let numericSum = 0;
            let periodSum: string | null = null;
            let sawPeriod = false;
            // A coded value (money) adds through its own algebra, which refuses two units.
            let codedSum: unknown = null;
            let codedHandler: CodedMagnitude | null = null;
            let sawBare = false;
            for (const record of filtered) {
                const value = compiledExpr(createRecordContext(record, ctx));
                if (value == null) continue;
                const handler = magnitudeApplies(coded, value, codedSum ?? value);
                if (handler) {
                    codedHandler = handler;
                    codedSum = codedSum === null ? value : applyMagnitude(handler, '+', codedSum, value);
                } else if (typeof value === 'string') {
                    sawPeriod = true;
                    if (periodSum === null) {
                        periodSum = value;
                    } else {
                        const next: string | null = ctx.calendar ? ctx.calendar.addPeriods(periodSum, value, 1) : null;
                        if (next === null) return null; // unresolvable span → fail-closed
                        periodSum = next;
                    }
                } else {
                    sawBare = true;
                    numericSum += value as number;
                }
            }
            if (codedSum !== null) {
                // Money and a bare number in one column have no sum, whatever the row order: the algebra refuses it.
                return codedHandler !== null && (sawBare || sawPeriod) ? applyMagnitude(codedHandler, '+', codedSum, numericSum) : codedSum;
            }
            // No row contributed a value (every one was null): the sum has none, whatever the
            // column's type — as SQL `SUM`, and as `min`/`max` here. A bare `0` would be a number
            // stored in a `currency` or `period` field.
            if (!sawBare && !sawPeriod) return null;
            return sawPeriod ? periodSum : numericSum;
        }
        case 'avg': {
            if (!compiledExpr) return null;
            let total = 0;
            let count = 0;
            for (const record of filtered) {
                const value = compiledExpr(createRecordContext(record, ctx));
                if (value != null) {
                    total += value as number;
                    count++;
                }
            }
            return count > 0 ? total / count : null;
        }
        case 'min': {
            if (!compiledExpr) return null;
            let min: unknown = null;
            for (const record of filtered) {
                const value = compiledExpr(createRecordContext(record, ctx));
                if (value != null && (min === null || ordersBefore(coded, '<', value, min))) min = value;
            }
            return min;
        }
        case 'max': {
            if (!compiledExpr) return null;
            let max: unknown = null;
            for (const record of filtered) {
                const value = compiledExpr(createRecordContext(record, ctx));
                if (value != null && (max === null || ordersBefore(coded, '>', value, max))) max = value;
            }
            return max;
        }
        }
    };
}

/**
 * Whether `min`/`max` keeps `value` over the best so far. Two coded values go through their own
 * algebra, which refuses two units. Bare `<` over two objects is false whatever they hold, which
 * answered the collection's first row as its extreme.
 */
function ordersBefore(coded: CodedMagnitude | null, operator: '<' | '>', value: unknown, best: unknown): boolean {
    const handler = magnitudeApplies(coded, value, best);
    if (handler) return applyMagnitude(handler, operator, value, best) === true;
    return operator === '<' ? (value as number) < (best as number) : (value as number) > (best as number);
}

export function createRecordContext(
    record: Record<string, unknown>,
    parentContext: ExecutionContext,
): ExecutionContext {
    // EVERY seam of the evaluation the aggregation runs in, by reference — the resolvers, the
    // calendar, the clock, the tenant zone, the wall-clock renderer — so `now()`, `today()`,
    // temporal arithmetic and a zoned literal answer inside `sum(…)` / `count(…)` what they answer
    // outside it. They were listed one by one, and every seam the list forgot made its functions
    // null or throw inside an aggregation only: `now()` threw, so a check counting rows
    // `where due_at < now()` failed every write it guarded.
    //
    // Except `rawDatetime`: it reads the PRIMARY record's raw datetime, which is the wrong record
    // here, and a collection row's raw datetime is not preserved (canonicalized to an instant) — so
    // a collection `datetime ± period` fails closed to null.
    const { rawDatetime: _primaryRecordOnly, ...seams } = parentContext;
    return {
        ...seams,
        field: (name: string) => ownValue(record, name) ?? null,
    };
}

// ============================================================================
// FUNCTION CALLS
// ============================================================================

/**
 * Compile a function `Call` by dispatching through the ONE function registry —
 * the same authority publish-time inference typed against, so evaluation can never diverge from
 * typing. The registry is reached through {@link CompilerPorts.resolveFunction}: L0 holds
 * the call protocol, L1 holds the overload table. The overload is resolved by
 * `(arity, wallClockOperand)` — the type-blind runtime cannot re-derive an argument's type, so it
 * relies on the `wallClockOperand` bit stamped by the publish rewrite. For a wall-clock overload
 * the datetime argument is compiled to its RAW wall-clock string (see {@link compileRawWallClock})
 * rather than its instant, so the impl parses it purely.
 */
function compileCall(
    node: CallNode,
    compileNode: CompileNode,
    ports: CompilerPorts,
): CompiledExpression {
    const sig = ports.resolveFunction(node, node.args.length);
    if (!sig) {
        // Publish already rejects unknown / ill-typed calls; this is a defensive backstop only.
        return () => { throw new ValidationError([`Unknown function: ${node.callee}`]); };
    }
    if (sig.requiresWallClockOperand) {
        // The datetime argument (arg 0) is read as a wall-clock string; the family is unary.
        const rawWallClock = compileRawWallClock(node.args[0], compileNode);
        const restArgs = node.args.slice(1).map(compileNode);
        return (ctx) => sig.impl([rawWallClock(ctx), ...restArgs.map(a => a(ctx))], ctx);
    }
    const compiledArgs = node.args.map(compileNode);
    return (ctx) => sig.impl(compiledArgs.map(a => a(ctx)), ctx);
}

/**
 * Compile a `requiresWallClockOperand` function's datetime argument to its RAW wall-clock string —
 * the three shapes the publish operand restriction guarantees: a datetime field reference
 * (its stored `wallClock±oo:oo[Zone]` via `ctx.rawDatetime`), a datetime literal (its carried
 * `wallClock`), or `now()` (the clock instant rendered in the tenant zone via the one polyfill-
 * confined `ctx.instantToWallClock` seam). All three feed the SAME pure parser downstream.
 */
function compileRawWallClock(arg: ExpressionAST, compileNode: CompileNode): CompiledExpression {
    if (arg.type === 'Identifier') {
        return (ctx) => (ctx.rawDatetime ? ctx.rawDatetime(arg.name) : null);
    }
    if (arg.type === 'DatetimeLiteral') {
        // A literal naming a zone is read in that zone, from the instant it names: `Z`
        // states the UTC face, and a stated offset the instant (one its zone does not have
        // there is refused at publish, so an evaluated literal always names one).
        const zone = arg.zone;
        if (zone === undefined) return () => arg.wallClock;
        const raw = datetimeLiteralText(arg);
        return (ctx) => {
            if (!ctx.resolveDatetime || !ctx.instantToWallClock) return null;
            const instant = ctx.resolveDatetime(raw);
            return instant === null ? null : ctx.instantToWallClock(instant, zone);
        };
    }
    if (arg.type === 'Call' && arg.callee === 'now') {
        const named = arg.args.map(compileNode);
        return (ctx) => wallClockOfClock(ctx, ...named.map(a => a(ctx)));
    }
    return () => null; // unreachable: publish restricts the operand to the three shapes above
}

/**
 * The clock's wall-clock string in ONE zone: the tenant's for `now()`, or the one `now(zone)` names
 * — a value of the written record or of one it references. The single resolution every
 * clock builder shares (`now`, `today`, and the extractors over `now(…)`). No clock or no renderer
 * in the context → `null`, and a missing tenant zone → `null`, as before.
 *
 * A NAMED zone that is missing or no IANA name THROWS: a check reading it is then unevaluable,
 * and an unevaluable check refuses the write. A `null` would be a check that did not fire, which
 * lets the write through — the opposite of failing closed.
 */
export function wallClockOfClock(ctx: ExecutionContext, ...named: readonly unknown[]): string | null {
    if (!ctx.clock || !ctx.instantToWallClock) return null;
    if (named.length === 0) return ctx.instantToWallClock(ctx.clock(), ctx.tenantZone ? ctx.tenantZone() : null);
    const zone = named[0];
    const wallClock = typeof zone === 'string' && zone !== '' ? ctx.instantToWallClock(ctx.clock(), zone) : null;
    if (wallClock === null) throw new Error(`the clock is read in ${zone === null || zone === undefined || zone === '' ? 'a missing zone' : 'a zone that is not an IANA name'}`);
    return wallClock;
}
