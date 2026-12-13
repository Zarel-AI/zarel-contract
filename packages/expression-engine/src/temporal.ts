// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Temporal canonicalization primitive.
 *
 * The expression engine's ONE canonical temporal unit. A `date` field value
 * reaches the engine as an ISO string (nothing coerces it upstream); the runtime
 * operators treat operands as numbers, so `end_date - start_date` on raw strings
 * silently yields `NaN`. This module canonicalizes `date` values to a numeric
 * UTC-millisecond epoch at the ExecutionContext boundary — the SINGLE authority
 * for that conversion, owned here because this package also defines the
 * unit a `duration` is measured in (the same milliseconds).
 *
 * Storage is unaffected: `date` values remain ISO strings in the record; only the
 * in-memory context exposes epochs.
 */

import { hasKey, timeToMs, ownValue } from '@zarel-ai/core';

/**
 * Canonicalize a single temporal value to a UTC-millisecond epoch.
 *
 * Accepts an ISO string, a `Date`, or a numeric epoch (already canonical → passed
 * through, so the conversion is idempotent on re-reads). Fail-closed and null-safe:
 * `null`/`undefined`, an empty/unparseable string, `NaN`, or any other type yield
 * `null` — NEVER `NaN` — so downstream null-propagation rejects rather than
 * corrupting a computed value.
 */
export function dateToEpoch(value: unknown): number | null {
    if (value == null) return null;
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (value instanceof Date) {
        const ms = value.getTime();
        return Number.isNaN(ms) ? null : ms;
    }
    if (typeof value === 'string') {
        if (value.trim() === '') return null;
        const ms = Date.parse(value);
        return Number.isNaN(ms) ? null : ms;
    }
    return null;
}

/**
 * Render a UTC-millisecond epoch back to an ISO-8601 string — the inverse of
 * {@link dateToEpoch} for a `date` value. Used when a computed field is declared
 * `type: date`: the affine result (`start_date + grace`) is computed as an epoch and
 * must be serialized back to the stored/wire ISO representation, not persisted as a
 * raw number. A non-finite input returns `null`.
 */
export function epochToISODate(ms: unknown): string | null {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
    return new Date(ms).toISOString();
}

// Date write-normalization now lives in the `date` capability module
// (`@zarel-ai/contract-model/field-types/types/date.ts`), which owns the type's
// behavior; consumers reach it via `get('date').SqlComparable.normalizeLiteral`. The engine keeps
// only the DERIVED-result producer `epochToISODate` + the epoch canonicalizer `dateToEpoch`
// (the arithmetic authority).

/**
 * Return a shallow copy of `data` with every field named in `dateFieldNames`
 * canonicalized to a UTC-millisecond epoch via {@link dateToEpoch}. All other
 * fields are copied verbatim. The input is never mutated. When `dateFieldNames`
 * is empty the input is returned unchanged (no allocation).
 *
 * Absent keys are not introduced; present `null`/unparseable values become `null`.
 */
export function canonicalizeTemporalFields(
    dateFieldNames: ReadonlySet<string>,
    data: Record<string, unknown>,
): Record<string, unknown> {
    if (dateFieldNames.size === 0) return data;
    const out: Record<string, unknown> = { ...data };
    for (const name of dateFieldNames) {
        if (hasKey(out, name)) out[name] = dateToEpoch(ownValue(out, name));
    }
    return out;
}

// Time write-normalization now lives in the `time` capability module,
// reached via `get('time').SqlComparable.normalizeLiteral`. The engine keeps only the eval-boundary
// `timeToMs` canonicalization (below), shared with the module through L0 `@zarel-ai/core`.

/**
 * Return a shallow copy of `data` with every field named in `timeFieldNames` canonicalized
 * to milliseconds-of-day via {@link timeToMs} — the eval-boundary sibling of
 * {@link canonicalizeTemporalFields} for dates. Applied in the compute
 * and checks contexts so a `time` operand is a number at runtime and `time − time` yields a
 * real span rather than `NaN`. Never mutates the input; returns it unchanged when empty.
 * Absent keys are not introduced; present `null`/unparseable values become `null`.
 */
export function canonicalizeTimeFields(
    timeFieldNames: ReadonlySet<string>,
    data: Record<string, unknown>,
): Record<string, unknown> {
    if (timeFieldNames.size === 0) return data;
    const out: Record<string, unknown> = { ...data };
    for (const name of timeFieldNames) {
        if (hasKey(out, name)) out[name] = timeToMs(ownValue(out, name));
    }
    return out;
}
