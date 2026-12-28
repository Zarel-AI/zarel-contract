// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Evaluation modes — the null-semantics regimes.
 *
 * Two regimes over one compiler. The mode is chosen by the site's scope profile, applied at COMPILE
 * time (not per evaluation), and is part of the compiled artefact's identity — a compiled expression
 * never crosses modes.
 *
 * | Mode | `==`/`!=` with a resolved null | Used by |
 * |---|---|---|
 * | `fail-closed` | **rule error** → reject | `binding.assert`, event conditions, transition rules |
 * | `engine` | null is falsy and propagates | computed fields, `entity.checks` |
 *
 * **This file is the port of `rules-evaluator-runtime.ts`'s guard, and it is ported BEFORE the rule
 * sites are wired through the shared compiler.** The other order leaves an
 * interval in which the write path evaluates with engine semantics — where `null != 5` is simply
 * `true` — which is fail-OPEN, and the gate that would notice is the same one being built.
 *
 * What `fail-closed` preserves from the shipped rules evaluator, exactly:
 *  - **strict resolution** — an absent field is an error, not `null` (the adapter enforces this)
 *  - **numeric coercion that throws** — `'abc' > 0` is a rule error, not `false`, and so is a text that only starts with a number
 *  - **temporal operands by when they are** — two stored dates, date-times or times are compared as milliseconds, never as text or numbers
 *  - **division by zero throws** rather than yielding `null`
 *  - **loose equality for non-null operands** (`==`, not `===`), so transition rules comparing a
 *    numeric string to a number are unaffected
 *
 * The ONE place `fail-closed` now DEPARTS from the original shipped evaluator is `and`/`or`: they
 * SHORT-CIRCUIT, using the operand-returning control flow `engine`
 * uses, so the presence-guard idiom `x == null or <use x>` works at rule sites and the two modes
 * differ only in resolution strictness. That short-circuit necessarily lives in the
 * COMPILER (it needs the un-evaluated operand thunks); the value-level `and`/`or` arms of
 * {@link failClosedBinary} below are off the compiled path — a compiled `and`/`or` never reaches
 * them — and are retained only for the function's totality.
 */

import { STRICT_DATETIME_RE, STRICT_DATE_RE, ValidationError, timeToMs } from '@zarel-ai/core';
import type { BinaryOperator } from './expression-ast.js';
import { magnitudeApplies, applyMagnitude } from './coded-magnitude.js';
import type { CodedMagnitude } from './ports.js';

export type EvaluationMode = 'fail-closed' | 'engine';

/**
 * Coerce to a number the way the shipped rules evaluator does — throwing, never silently NaN.
 *
 * The refusal names the operand's KIND, never its value: the text becomes a rule's `detail`, which
 * the `state_machine` chain stores and a 422 answers, and a flow `rule_engine` step's failure, and
 * the operand can be a `personal` field's value (ADR-0153; `regulatory` §6).
 */
export function toNumber(value: unknown, label: string): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
        // The whole text or nothing: a number read off the start of `2026-12-21` is its year.
        const n = value.trim() === '' ? Number.NaN : Number(value);
        if (!Number.isNaN(n)) return n;
    }
    throw new ValidationError([`Cannot convert ${label} (${kindOf(value)}) to number`]);
}

/** A stored temporal value as the milliseconds it is ordered by: an instant for a date or a date-time, the time of day for a time. */
function temporalOf(value: unknown): { readonly kind: 'instant' | 'time-of-day'; readonly ms: number } | null {
    if (typeof value !== 'string') return null;
    const time = timeToMs(value);
    if (time !== null) return { kind: 'time-of-day', ms: time };
    // A stored date-time states its offset, and its zone's name after it says nothing more of when it is. One with no offset names no instant.
    const zoned = STRICT_DATETIME_RE.exec(value);
    if (zoned === null ? !STRICT_DATE_RE.test(value) : zoned[8] === undefined) return null;
    const ms = Date.parse(value.split('[', 1)[0] ?? '');
    return Number.isNaN(ms) ? null : { kind: 'instant', ms };
}

/**
 * Two temporal operands of one kind, as the numbers they are compared by. A rule site hands a record's values over as they are stored, so
 * its dates arrive as text; publish has already held the two to one type. `null` when the operands are not such a pair.
 */
function temporalPair(left: unknown, right: unknown): readonly [number, number] | null {
    const l = temporalOf(left);
    const r = l === null ? null : temporalOf(right);
    return l === null || r === null || l.kind !== r.kind ? null : [l.ms, r.ms];
}

/** What `toNumber`'s refusal says of an operand: its kind, which carries none of its value. */
function kindOf(value: unknown): string {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'a list';
    switch (typeof value) {
    case 'string': return 'a string that is not a number';
    case 'object': return 'an object';
    case 'undefined': return 'undefined';
    default: return `a ${typeof value}`;
    }
}

/** True when a value counts as "absent or null" for the presence guard. */
export const isNullish = (value: unknown): boolean => value === null || value === undefined;

/**
 * Whether two evaluated operands of `==`/`!=` are equal — never by reference.
 *
 * Two lists are equal when they have the same length and are equal element by element, in order,
 * whatever the list type (`reference[]` included). A list against a value that is not a list, and
 * two objects that are not lists (an `address`, a `geolocation` — a coded amount is compared by its
 * handler before this is reached), have no defined equality: publish refuses such an operand where
 * it can see its type, and an evaluation that meets one anyway throws, so a guard fails closed
 * instead of comparing two references, which `===` answers `false` for every pair of objects. A
 * null operand is a presence test and answers by identity, as it always did.
 *
 * An object against a scalar is UNEQUAL, not refused: that is the row a composite write creates
 * inline, which the check view holds in a `reference` field (or a `reference[]` element) in place of
 * the id it will get — a new record, which no stored id names. Nothing is compared by reference.
 *
 * `primitive` is the mode's equality of two scalars: `===` in `engine`, loose `==` in `fail-closed`.
 */
export function equalValues(left: unknown, right: unknown, primitive: (a: unknown, b: unknown) => boolean): boolean {
    if (isNullish(left) || isNullish(right)) return left === right;
    const leftIsList = Array.isArray(left);
    const rightIsList = Array.isArray(right);
    if (leftIsList && rightIsList) {
        const a = left as readonly unknown[];
        const b = right as readonly unknown[];
        return a.length === b.length && a.every((element, i) => equalValues(element, b[i], primitive));
    }
    if (leftIsList || rightIsList) {
        throw new ValidationError(['a list can only be compared with another list']);
    }
    const leftIsObject = typeof left === 'object';
    const rightIsObject = typeof right === 'object';
    if (leftIsObject && rightIsObject) throw new ValidationError(['an object has no defined equality']);
    if (leftIsObject || rightIsObject) return false;
    return primitive(left, right);
}

/** `engine`'s equality of two scalars. */
export const strictlyEqual = (a: unknown, b: unknown): boolean => a === b;

/** `fail-closed`'s equality of two scalars: loose, so a numeric string equals its number. */
export const looselyEqual = (a: unknown, b: unknown): boolean => a == b;

/** What two dates can be asked: which comes first, whether they are one, and how long lies between them. */
const TEMPORAL_OPERATORS: ReadonlySet<BinaryOperator> = new Set<BinaryOperator>(['<', '<=', '>', '>=', '==', '!=', '-']);

/**
 * The fail-closed binary operator semantics, over already-evaluated operands.
 *
 * `==`/`!=` here handle only the NON-guard case: the compiler recognises a literal-`null` sibling
 * structurally and emits the presence-guard closure instead, so by the time a comparison reaches
 * this function a null operand really is a rule error.
 */
export function failClosedBinary(
    op: BinaryOperator,
    left: unknown,
    right: unknown,
    codedMagnitude: CodedMagnitude | null,
): unknown {
    // The coded-magnitude handler first, and this is the repair of a real defect: every arm below
    // reaches for `toNumber`,
    // which THROWS on a coded value's stored object — so a rule scaling a `currency` field produced
    // *"Cannot convert left ([object Object]) to number"*, was caught into `passed: false`, and
    // refused the transition it gated. `magnitudeApplies` carries the nullish test, so the `==`/`!=`
    // arm below still gives a null operand its better message — and so the two modes cannot drift on
    // that condition, which is exactly how a fail-open got in.
    const coded = magnitudeApplies(codedMagnitude, left, right);
    if (coded) return applyMagnitude(coded, op, left, right);
    const temporal = TEMPORAL_OPERATORS.has(op) ? temporalPair(left, right) : null;
    if (temporal) return failClosedBinary(op, temporal[0], temporal[1], null);
    switch (op) {
    case '+': return toNumber(left, 'left') + toNumber(right, 'right');
    case '-': return toNumber(left, 'left') - toNumber(right, 'right');
    case '*': return toNumber(left, 'left') * toNumber(right, 'right');
    case '/': {
        const divisor = toNumber(right, 'right');
        if (divisor === 0) throw new ValidationError(['Division by zero']);
        return toNumber(left, 'left') / divisor;
    }
    case '%': {
        // Unreachable through a scope-profiled site — the narrow profiles forbid `%`.
        // Kept total rather than falling through to the "unknown operator" arm, which would report
        // the wrong cause if the belt were ever bypassed.
        const divisor = toNumber(right, 'right');
        if (divisor === 0) throw new ValidationError(['Division by zero']);
        return toNumber(left, 'left') % divisor;
    }
    case '>': return toNumber(left, 'left') > toNumber(right, 'right');
    case '<': return toNumber(left, 'left') < toNumber(right, 'right');
    case '>=': return toNumber(left, 'left') >= toNumber(right, 'right');
    case '<=': return toNumber(left, 'left') <= toNumber(right, 'right');
    case '==':
    case '!=': {
        if (isNullish(left) || isNullish(right)) {
            throw new ValidationError([
                `null operand in '${op}' comparison — use '== null' / '!= null' to guard the null case`,
            ]);
        }
        // Non-null: historical LOOSE equality between scalars, deliberately. Tightening to `===`
        // here would change transition-rule outcomes that compare a numeric string against a
        // number. Two lists compare by value, and no other object compares at all.
        const equal = equalValues(left, right, looselyEqual);
        return op === '==' ? equal : !equal;
    }
    // `and`/`or` are SHORT-CIRCUITED by the compiler and so never reach this
    // value-level fold, which cannot short-circuit — both operands are already evaluated here. Kept
    // total (like `%` above) so the function stays exhaustive if ever called directly; the boolean
    // fold is the correct value-level meaning for that off-path case.
    case 'and': return Boolean(left) && Boolean(right);
    case 'or': return Boolean(left) || Boolean(right);
    }
}

/** The fail-closed unary semantics. `not` is forbidden by the narrow profiles; `-` coerces. */
export function failClosedUnary(op: 'not' | '-', value: unknown): unknown {
    if (op === '-') return -toNumber(value, 'operand');
    // Unreachable through a scope-profiled site (the narrow profiles forbid `not`), but total.
    return !value;
}

/**
 * The strict field resolution `fail-closed` requires: an absent field is an ERROR.
 *
 * The engine mode's `ctx.field` returns `null` for an unknown name, which is right for a computed
 * field (null propagates and the value is simply absent) and wrong for a rule (a rule that silently
 * reads `null` for a misspelt field is fail-open).
 */
export function assertResolved(value: unknown, what: string): unknown {
    if (value === undefined) {
        throw new ValidationError([`${what} not found in record context`]);
    }
    return value;
}
