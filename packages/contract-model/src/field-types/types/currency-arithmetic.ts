// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Exact arithmetic over a `currency`'s `amount`, which is stored as a JSON number — a binary float.
 *
 * `10.1 + 20.2` is `30.299999999999997` in a float, and a checkout refuses a total with more than
 * four fractional digits. So the arithmetic is done on the amount's DECIMAL spelling (`String`, the
 * shortest one that round-trips, which is the amount stored) as an integer and a power of ten, and
 * only the answer is turned back into a number.
 *
 *  - `+` and `-` are exact: no rounding exists for them.
 *  - `· number` and `/ number` round the exact result HALF-EVEN to {@link MONEY_FRACTION_DIGITS}
 *    fractional digits when it has more. That is the one place a rounding happens, and it is here
 *    rather than in a constructor so the rule reads once (`contracts` §10).
 */

/**
 * The platform's four-digit ceiling on a money amount (`payments` §9). `payment-port` is pure and
 * cannot import this, so a test holds its `UNITS_PER_WHOLE` equal to `10 ** MONEY_FRACTION_DIGITS`.
 */
export const MONEY_FRACTION_DIGITS = 4;

interface Decimal {
    /** The value is `units / 10 ** scale`. */
    readonly units: bigint;
    readonly scale: number;
}

const POW10 = (n: number): bigint => 10n ** BigInt(n);

const DECIMAL = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/;

/** A finite number's shortest decimal spelling, exactly. */
function decimalOf(value: number): Decimal {
    const match = DECIMAL.exec(String(value));
    if (match === null) throw new Error(`currency-arithmetic: ${String(value)} has no decimal spelling`);
    const [, sign, whole, fraction = '', exponent = '0'] = match;
    const scale = fraction.length - Number(exponent);
    const digits = BigInt(`${whole}${fraction}`) * (sign === '-' ? -1n : 1n);
    return scale < 0 ? { units: digits * POW10(-scale), scale: 0 } : { units: digits, scale };
}

/** The nearest number to the exact decimal — the correctly rounded parse of its spelling. */
const numberOf = (d: Decimal): number => Number(`${d.units}e-${d.scale}`);

/** `numerator / denominator` rounded half-even to an integer; `denominator` is not zero. */
function divideHalfEven(numerator: bigint, denominator: bigint): bigint {
    const negative = (numerator < 0n) !== (denominator < 0n);
    const n = numerator < 0n ? -numerator : numerator;
    const d = denominator < 0n ? -denominator : denominator;
    let quotient = n / d;
    const twiceRemainder = (n % d) * 2n;
    if (twiceRemainder > d || (twiceRemainder === d && quotient % 2n === 1n)) quotient += 1n;
    return negative ? -quotient : quotient;
}

/** The decimal with at most {@link MONEY_FRACTION_DIGITS} fractional digits, rounded half-even. */
function toCeiling(d: Decimal): Decimal {
    if (d.scale <= MONEY_FRACTION_DIGITS) return d;
    return { units: divideHalfEven(d.units, POW10(d.scale - MONEY_FRACTION_DIGITS)), scale: MONEY_FRACTION_DIGITS };
}

const allFinite = (...values: number[]): boolean => values.every(Number.isFinite);

function align(a: Decimal, b: Decimal): [bigint, bigint, number] {
    const scale = Math.max(a.scale, b.scale);
    return [a.units * POW10(scale - a.scale), b.units * POW10(scale - b.scale), scale];
}

export function addAmounts(left: number, right: number): number {
    if (!allFinite(left, right)) return left + right;
    const [a, b, scale] = align(decimalOf(left), decimalOf(right));
    return numberOf({ units: a + b, scale });
}

export function subtractAmounts(left: number, right: number): number {
    if (!allFinite(left, right)) return left - right;
    const [a, b, scale] = align(decimalOf(left), decimalOf(right));
    return numberOf({ units: a - b, scale });
}

export function scaleAmount(amount: number, by: number): number {
    if (!allFinite(amount, by)) return amount * by;
    const a = decimalOf(amount);
    const b = decimalOf(by);
    return numberOf(toCeiling({ units: a.units * b.units, scale: a.scale + b.scale }));
}

/** `by` is not zero: the kernel refuses a divide by zero before it reaches the handler. */
export function divideAmount(amount: number, by: number): number {
    if (!allFinite(amount, by)) return amount / by;
    const a = decimalOf(amount);
    const b = decimalOf(by);
    // amount / by = (a.units · 10^b.scale) / (b.units · 10^a.scale), asked at the ceiling's digits.
    const units = divideHalfEven(
        a.units * POW10(b.scale + MONEY_FRACTION_DIGITS),
        b.units * POW10(a.scale),
    );
    return numberOf({ units, scale: MONEY_FRACTION_DIGITS });
}
