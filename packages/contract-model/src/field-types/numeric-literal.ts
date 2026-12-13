// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The `SqlComparable.normalizeLiteral` of the number-backed types — `number`, `duration` and
 * `reference` — written once, because the three store the same thing: a JSON number.
 *
 * A caller literal is a number, or TEXT spelling a decimal, which is kept as written: a query string carries every scalar as
 * text, so `?filters[qty]=5` reaches the list filter as `'5'`, exactly as a date filter reaches it
 * as `'2026-01-01'`, and the temporal types normalize their text the same way. Anything
 * else — a non-finite number, text that is not a whole decimal (`'5abc'`, `'0x10'`), a boolean —
 * is `null`, the descriptor's "can never match".
 */

/**
 * A decimal written as text. Unambiguous on purpose: each digit belongs to exactly one group, so a
 * long input is decided in linear time. `\d+\.?\d*` splits a run of digits between its two groups
 * in O(n) ways and backtracks quadratically — measured, ten seconds for a 100k-digit value.
 */
const DECIMAL_TEXT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export function normalizeNumericLiteral(value: unknown): string | null {
    if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null;
    if (typeof value !== 'string') return null;
    // The text itself, never a round trip through a float: a database compares the stored number
    // exactly, and `Number('9007199254740993')` is 9007199254740992. A spelling too large for a
    // float is still refused, so no literal reaches a comparison as Infinity.
    const text = value.trim();
    return DECIMAL_TEXT.test(text) && Number.isFinite(Number(text)) ? text : null;
}
