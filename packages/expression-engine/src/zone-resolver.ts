// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `ZoneResolver` — the DI seam for IANA named-zone / DST resolution.
 *
 * The expression-engine is dependency-pure (publishable) and must NOT bundle a tz
 * database. It owns only this INTERFACE; the concrete implementation (backed by the
 * IANA tz data) lives in the runtime and is INJECTED at the record
 * write path, the runtime `ExecutionContext`, and the publish-validator — never the
 * L1-pure type-inference pass (which only recognizes/types a `datetime` syntactically).
 * DI over ambient state — no `Date.now`, no process TZ.
 */
export interface ZoneResolver {
    /** True iff `zoneId` is a valid IANA zone (`America/New_York`) or fixed offset (`UTC`, `+05:30`). */
    isValidZone(zoneId: string): boolean;

    /**
     * Resolve a wall-clock (`2026-11-05T09:00:00`) in `zoneId` to its UTC-millisecond
     * instant. Fixed disambiguation policy: a spring-forward GAP (a wall-clock that does
     * not exist) → `null` (rejected upstream); a fall-back OVERLAP (occurs twice) → the
     * EARLIER instant. Returns `null` for an invalid zone or unparseable wall-clock.
     */
    wallClockToInstant(wallClock: string, zoneId: string): number | null;

    /** Render a UTC-millisecond instant in `zoneId` back to its wall-clock + offset. */
    instantToZoned(epochMs: number, zoneId: string): { wallClock: string; offset: string };
}

/**
 * `CalendarArithmetic` — the sibling DI seam for `period` (calendar-span) math.
 *
 * It lives in `@zarel-ai/expression-core` because the compiler consults it through
 * `ExecutionContext.calendar`, and the compiler is L0. {@link ZoneResolver} stays here: the
 * compiler never consults it — only the L1 type-inference/validator passes and the runtime do.
 * Re-exported so `zone-resolver.ts` remains the one place to read about both seams together.
 */
export type { CalendarArithmetic } from '@zarel-ai/expression-core';
