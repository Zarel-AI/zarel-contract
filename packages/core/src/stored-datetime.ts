// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Parse a STORED offset-explicit `datetime` to a SQL-comparable
 * instant literal. Lives in L0 `core` (not the expression engine) because it is a
 * pure string primitive shared by two unrelated write-path consumers — the list/filter
 * SQL derivation (`data-access`) and the uniqueness pre-check (`record-authorization`) —
 * so neither has to depend on the temporal expression engine to derive an instant.
 */

/**
 * A stored offset-explicit datetime with a time-of-day and a REQUIRED explicit
 * offset/`Z` (no zone bracket — that is stripped first). This is the offset-bearing
 * remainder of the storage form `wallClock±oo:oo[Zone]`.
 */
const STORED_DATETIME_INSTANT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse a STORED offset-explicit `datetime` to a SQL-comparable instant literal.
 * The stored form is `wallClock±oo:oo[Zone]`, or a verbatim `Z`/fixed-offset
 * ISO. Strips the `[Zone]` tag (a no-op when absent), then REQUIRES an explicit
 * offset/`Z` on the remainder — a zoneless or named-zone-only value returns `null`
 * (there is no zone resolver here, so never a wrong-instant guess against server-local
 * time; fail-closed). The returned string retains its original offset and is directly
 * castable to `timestamptz`.
 *
 * Offset grammar is whole-minute (`±HH:MM` / `Z`), matching `STRICT_DATETIME_RE` and
 * the rest of the stored form (and `Date.parse`, which rejects sub-minute offsets). A stored
 * value with a rare sub-minute historical offset (`±HH:MM:SS`, e.g. a pre-1911 named-zone
 * datetime) therefore returns `null` here → the app pre-check skips that field and the
 * `records_unique_live_instant_uq` DB index (which casts via Postgres, accepting the
 * seconds offset) remains the correctness backstop. Fail-safe, not fail-open.
 *
 * SINGLE SOURCE for deriving a comparable instant from a stored datetime: used by the
 * list/filter SQL (`data-access` `normalizeDatetimeFilterLiteral`) and the uniqueness
 * pre-check (`record-authorization` `validateUniqueFields`) so the two never diverge.
 */
export function storedDatetimeToInstant(stored: unknown): string | null {
    if (typeof stored !== 'string') return null;
    const withoutZone = stored.trim().replace(/\[[^\]]+\]$/, '');
    if (!STORED_DATETIME_INSTANT_RE.test(withoutZone)) return null;
    return Number.isNaN(Date.parse(withoutZone)) ? null : withoutZone;
}
