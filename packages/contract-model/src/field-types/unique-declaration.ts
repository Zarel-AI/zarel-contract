// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What a field's `constraints` declare about uniqueness: `unique: true` — no two live records hold
 * the value — and, beside it, `unique_where` — no two live records that the condition keeps hold it. Each key has
 * one type: `unique` is a boolean, `unique_where` an expression. ONE definition of "this field claims uniquely,
 * and under what condition", read by every consumer of the block, so none of them tests `unique === true` alone
 * and silently reads a conditional declaration as none.
 */

const keyOf = (constraints: unknown, key: 'unique' | 'unique_where'): unknown =>
    typeof constraints === 'object' && constraints !== null ? (constraints as Record<string, unknown>)[key] : undefined;

/** Whether `constraints` declares uniqueness — unconditional, or under a `unique_where`. */
export function claimsUnique(constraints: unknown): boolean {
    return keyOf(constraints, 'unique') === true;
}

/** The condition a record must hold to claim its value, or `undefined` when the claim is unconditional or absent. */
export function uniqueWhereOf(constraints: unknown): string | undefined {
    const where = keyOf(constraints, 'unique_where');
    return typeof where === 'string' && claimsUnique(constraints) ? where : undefined;
}
