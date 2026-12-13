// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * @zarel-ai/temporal-zones — IANA named-zone / DST resolution.
 *
 * The concrete {@link ZoneResolver} backing the interface owned by the pure
 * `@zarel-ai/expression-engine`. This package CONFINES `@js-temporal/polyfill`
 * (the IANA tz database) so the engine stays dependency-pure — the sole place that
 * import may appear. Injected at the write, runtime, and publish seams.
 */
import { Temporal } from '@js-temporal/polyfill';
import { STRICT_DATETIME_RE, STRICT_PERIOD_RE, type CalendarArithmetic, type ZoneResolver } from '@zarel-ai/expression-engine';

/**
 * True iff `value` is a syntactically-valid `datetime` that carries NEITHER an
 * explicit offset NOR a named zone — the only form that needs the tenant timezone
 * to resolve. Lets the write seam skip the tenant-TZ lookup entirely
 * when every datetime value is already zoned.
 */
export function isZonelessDatetime(value: string): boolean {
    const m = STRICT_DATETIME_RE.exec(value.trim());
    return m !== null && !m[8] && !m[10];
}

/**
 * Build the canonical `ZoneResolver`. Disambiguation policy (fixed): a spring-forward GAP →
 * `null` (a wall-clock that does not exist is rejected upstream); a fall-back OVERLAP → the
 * EARLIER of the two valid instants.
 */
export function createZoneResolver(): ZoneResolver {
    return {
        isValidZone(zoneId: string): boolean {
            try {
                // Throws for an unknown IANA id / malformed offset.
                Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(zoneId);
                return true;
            } catch {
                return false;
            }
        },

        wallClockToInstant(wallClock: string, zoneId: string): number | null {
            let pdt: Temporal.PlainDateTime;
            try {
                pdt = Temporal.PlainDateTime.from(wallClock, { overflow: 'reject' });
            } catch {
                return null; // unparseable / calendar-invalid wall-clock
            }
            try {
                // `reject` throws on BOTH gap and overlap; the unambiguous case returns here.
                const zdt = pdt.toZonedDateTime(zoneId, { disambiguation: 'reject' });
                return Number(zdt.epochMilliseconds);
            } catch {
                // The `reject` throw is EITHER a DST ambiguity OR an invalid zone. Retry
                // under `earlier`; a still-throwing call is an invalid zone → null. Else
                // distinguish OVERLAP (earlier occurrence round-trips to the same
                // wall-clock) from GAP (earlier renders a DIFFERENT wall-clock — the time
                // does not exist).
                try {
                    const earlier = pdt.toZonedDateTime(zoneId, { disambiguation: 'earlier' });
                    return earlier.toPlainDateTime().equals(pdt)
                        ? Number(earlier.epochMilliseconds) // overlap → earlier instant
                        : null;                             // gap → reject
                } catch {
                    return null; // invalid zone
                }
            }
        },

        instantToZoned(epochMs: number, zoneId: string): { wallClock: string; offset: string } {
            const zdt = Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(zoneId);
            return { wallClock: zdt.toPlainDateTime().toString(), offset: zdt.offset };
        },
    };
}

/**
 * `instant → tenant-TZ wall-clock string` — the ONE polyfill-touching op the
 * expression engine needs for `today()` and for wall-clock extraction over `now()` (a bare instant).
 * Returns the wall-clock face (`YYYY-MM-DDTHH:MM:SS[.fff]`, no zone tag), which the engine parses
 * with the SAME pure parser it uses for stored datetimes (the polyfill stays confined here;
 * the engine holds only the `instantToWallClock` interface on `ExecutionContext`). `null` zone (no
 * tenant timezone configured) or an invalid zone → `null` (fail-closed).
 */
export function instantToWallClock(instant: number, zone: string | null): string | null {
    if (!zone) return null;
    try {
        return calendarResolver.instantToZoned(instant, zone).wallClock;
    } catch {
        return null; // invalid zone
    }
}

/**
 * The instant (epoch ms) the calendar `period` containing `instant` began in `zone`: midnight of
 * the day, of the ISO week's Monday, or of the month's first day, each read on the zone's wall clock, so a
 * period that crosses a DST change is 23 to 25 hours of its day and still begins at local midnight. A
 * midnight a DST gap skips begins at the first instant after it (Temporal's `startOfDay`). `null` zone
 * (no tenant timezone configured) or an invalid one → `null`: a caller fails closed.
 */
export function calendarPeriodStart(instant: number, period: 'day' | 'week' | 'month', zone: string | null): number | null {
    if (!zone) return null;
    try {
        const date = Temporal.Instant.fromEpochMilliseconds(instant).toZonedDateTimeISO(zone).toPlainDate();
        const first = period === 'day' ? date
            : period === 'week' ? date.subtract({ days: date.dayOfWeek - 1 })
                : date.with({ day: 1 });
        return Number(first.toZonedDateTime(zone).epochMilliseconds);
    } catch {
        return null; // invalid zone
    }
}

/**
 * What a datetime's STATED offset is held to, when it also names a zone — Temporal's own
 * `offset` option, of which this package admits two, one per side of storage:
 *  - `reject`, for what is being WRITTEN — a record value, a contract's literal at publish: the
 *    offset must be one the zone has at that wall-clock, and then it decides WHICH instant (on a
 *    DST fold, where the wall-clock occurs twice, the two offsets name the two instants). Any
 *    other offset makes the value malformed, and the write is refused.
 *  - `use`, for what was ALREADY written — a stored value read back, a snapshot restored,
 *    a published literal evaluated: the offset decides the instant, whatever the zone's rules say
 *    now. It was valid when it was written, and the zone's rules may have moved since; the
 *    instant it recorded is what SQL reads too (`split_part(…,'[',1)::timestamptz`), so reading it
 *    any other way would make one stored value two instants — or none.
 */
export type DatetimeOffsetPolicy = 'reject' | 'use';

/** A datetime, parsed: the instant it names, and the zone it was stated in (`null` for an offset alone). */
interface ParsedDatetime {
    readonly instant: number;
    readonly wallClock: string;
    readonly zone: string | null;
    /** The offset as written (`Z` / `±hh:mm`), if one was. */
    readonly offset: string | null;
    /**
     * The written wall-clock is the zone's own at the instant. False under `Z` with a zone (it is the
     * UTC face), and under `use` for an offset the zone does not have there: then the zone's face
     * has to be rendered from the instant.
     */
    readonly facesZone: boolean;
}

/**
 * THE parse of a `datetime` string — the write normalizer, the read boundary and the
 * expression literals all go through this one, so a value means the same instant wherever it is
 * read. It used to be three, and they disagreed: the write took the ZONE and discarded a stated
 * offset, so on a fold `01:30-05:00[America/New_York]` was stored as the EARLIER 01:30 (05:30Z),
 * while a filter, which casts the offset, read the later one (06:30Z); and `…Z[America/New_York]`
 * resolved the UTC face as a New York wall-clock, four hours off.
 *
 *  - an offset and a zone: RFC 9557. `Z` names the instant and the zone only says where to render
 *    it; `±hh:mm` is held to the zone by `offsetPolicy` (`reject` refuses one the zone does not
 *    have there; `use` takes the instant it states);
 *  - a zone alone: the wall-clock resolved in it (a DST gap → `null`, a fold → the earlier
 *    instant);
 *  - an offset alone: the instant it states;
 *  - neither: the wall-clock in `zonelessIn` (the tenant timezone at a write), else `null`.
 */
function parseDatetime(
    value: unknown,
    zonelessIn: string | null,
    resolver: ZoneResolver,
    offsetPolicy: DatetimeOffsetPolicy,
): ParsedDatetime | null {
    if (typeof value !== 'string') return null;
    const m = STRICT_DATETIME_RE.exec(value.trim());
    if (!m) return null;
    const wallClock = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${m[7] ?? ''}`;
    const offset = m[8];   // 'Z' / ±hh:mm, if any
    const zone = m[10];    // IANA zone inside [...], if any

    if (zone !== undefined) {
        if (!resolver.isValidZone(zone)) return null;
        if (offset === 'Z') {
            const instant = offsetInstant(wallClock, offset);
            return instant === null ? null : { instant, wallClock, zone, offset, facesZone: false };
        }
        if (offset !== undefined) {
            const stated = statedInZone(wallClock, offset, zone);
            if (stated !== null) return { instant: stated, wallClock, zone, offset, facesZone: true };
            if (offsetPolicy === 'reject') return null;
            const used = offsetInstant(wallClock, offset);
            return used === null ? null : { instant: used, wallClock, zone, offset, facesZone: false };
        }
        const resolved = resolver.wallClockToInstant(wallClock, zone);
        return resolved === null ? null : { instant: resolved, wallClock, zone, offset: null, facesZone: true };
    }
    if (offset !== undefined) {
        const instant = offsetInstant(wallClock, offset);
        return instant === null ? null : { instant, wallClock, zone: null, offset, facesZone: true };
    }
    if (zonelessIn === null) return null;
    const resolved = resolver.wallClockToInstant(wallClock, zonelessIn);
    return resolved === null ? null : { instant: resolved, wallClock, zone: zonelessIn, offset: null, facesZone: true };
}

/** The instant a fixed offset (`Z`, `±hh:mm`) states for a wall-clock, or `null` if it is not one. */
function offsetInstant(wallClock: string, offset: string): number | null {
    try {
        return Number(Temporal.Instant.from(`${wallClock}${offset}`).epochMilliseconds);
    } catch {
        return null;
    }
}

/** The instant `wallClock±offset` names in `zone`, when the zone has that offset there; else `null`. */
function statedInZone(wallClock: string, offset: string, zone: string): number | null {
    try {
        return Number(Temporal.ZonedDateTime.from(`${wallClock}${offset}[${zone}]`, { offset: 'reject' }).epochMilliseconds);
    } catch {
        return null;
    }
}

/**
 * The instant a promoted `DatetimeLiteralNode` names, from its RFC 9557 text — through
 * the same parse as a stored value, so a literal and the field it is compared with cannot read one
 * string as two instants. Zoneless literals are a publish error, so a zoneless one is `null`.
 *
 * `offsetPolicy` is the side of the contract's storage the literal is on: `reject` when it is
 * being PUBLISHED, where one whose offset its zone lacks is refused (`datetimeLiteralNamesAnInstant`, below), and
 * `use` when a published one is evaluated — it was valid when published.
 */
export function resolveDatetimeLiteral(raw: string, resolver: ZoneResolver, offsetPolicy: DatetimeOffsetPolicy): number | null {
    return parseDatetime(raw, null, resolver, offsetPolicy)?.instant ?? null;
}

/**
 * Canonicalize a STORED `datetime` string (always write-normalized to an explicit
 * zone/offset) to its UTC-ms instant — the read-boundary sibling of the engine's
 * `canonicalizeTemporalFields` for dates. Returns `null` for a malformed/zoneless value.
 *
 * Under `use`: a stored value is the instant its offset recorded, as SQL reads it, even after the
 * zone's rules have moved — a value valid when written never reads as `null`.
 */
export function datetimeStringToInstant(value: unknown, resolver: ZoneResolver): number | null {
    return parseDatetime(value, null, resolver, 'use')?.instant ?? null;
}

/**
 * Write-normalizer for a `datetime` value — the resolver-backed
 * sibling of the engine's pure `normalizeDateForStorage`. Returns the canonical stored
 * string, or `null` (→ the write seam rejects). Fail-closed:
 *  - named IANA zone (`…[Zone]`) → stored as `wallClock±oo:oo[Zone]`, the offset the zone has at
 *    that instant embedded (RFC 9557), so the value is instant-comparable in SQL via
 *    `split_part(…,'[',1)::timestamptz`. A stated offset decides the instant under
 *    `offsetPolicy`; `Z` names it outright, and the value is re-rendered in the zone;
 *  - fixed offset / `Z`, no named zone → stored verbatim (already offset-explicit);
 *  - zoneless → resolved in `tenantTimezone` and stored `wallClock±oo:oo[tenantTimezone]`;
 *    if `tenantTimezone` is absent → `null` (never a silent UTC assumption);
 *  - anything else (date-only, unparseable, invalid zone, DST-gap, an offset the zone does not
 *    have there under `reject`) → `null`.
 */
export function normalizeDatetimeForStorage(
    value: unknown,
    tenantTimezone: string | null,
    resolver: ZoneResolver,
    offsetPolicy: DatetimeOffsetPolicy,
): string | null {
    const parsed = parseDatetime(value, tenantTimezone, resolver, offsetPolicy);
    if (parsed === null) return null;
    if (parsed.zone === null) return (value as string).trim();
    const rendered = resolver.instantToZoned(parsed.instant, parsed.zone);
    // The written wall-clock is kept as written when it is the zone's own; otherwise — `Z`, which
    // stated the UTC face, or under `use` an offset the zone no longer has there — the zone's face
    // is rendered from the instant.
    return `${parsed.facesZone ? parsed.wallClock : rendered.wallClock}${rendered.offset}[${parsed.zone}]`;
}

// ============================================================================
// CALENDAR ARITHMETIC — the polyfill-confined `period` math.
// The pure `@zarel-ai/expression-engine` holds only the `CalendarArithmetic`
// interface; these are its implementation. `period` is a pure-calendar span.
// ============================================================================

const calendarResolver = createZoneResolver();

/** True iff a `Temporal.Duration` carries any time component (not a pure-calendar span). */
function hasTimeComponent(d: Temporal.Duration): boolean {
    return !!(d.hours || d.minutes || d.seconds || d.milliseconds || d.microseconds || d.nanoseconds);
}

/**
 * The canonical `period` string for a pure-calendar `Temporal.Duration`. A ZERO span is
 * rendered as `P0D` (a valid `STRICT_PERIOD_RE` form), NOT Temporal's default `PT0S` — a
 * time-part string that fails the calendar-period grammar and would break re-save / round-trip.
 */
function canonicalPeriodString(d: Temporal.Duration): string {
    return d.sign === 0 ? 'P0D' : d.toString();
}

/** Parse a validated `period` string to a pure-calendar `Temporal.Duration`, or `null`. */
function toCalendarDuration(period: string): Temporal.Duration | null {
    if (typeof period !== 'string' || !STRICT_PERIOD_RE.test(period.trim())) return null;
    try {
        const d = Temporal.Duration.from(period.trim());
        return hasTimeComponent(d) ? null : d;
    } catch {
        return null;
    }
}

/**
 * Write-normalizer / canonicalizer for a `period` value — the `temporal-zones`
 * sibling of `normalizeDateForStorage`. Maps every accepted spelling of one calendar span to a
 * single canonical ISO-8601 string (`P0Y1M0D → P1M`) via `Temporal.Duration.toString`, so
 * structural `==` and `unique` compare by text. Idempotent; rejects a time component / malformed.
 */
export function normalizePeriodForStorage(value: unknown): string | null {
    const d = typeof value === 'string' ? toCalendarDuration(value) : null;
    return d === null ? null : canonicalPeriodString(d);
}

/**
 * `date ± period → date`. A `date`'s engine form is a UTC-midnight epoch;
 * reconstruct the `LocalDate`, apply the calendar span with month-end clamping (`overflow:
 * 'constrain'`, leap-year correct — `2026-01-31 + P1M = 2026-02-28`), return the new UTC-midnight
 * epoch. Zoneless — no DST. `null` on a malformed period or non-finite epoch.
 */
export function addPeriodToDate(dateEpochMs: number, period: string, sign: 1 | -1): number | null {
    if (typeof dateEpochMs !== 'number' || !Number.isFinite(dateEpochMs)) return null;
    const dur = toCalendarDuration(period);
    if (dur === null) return null;
    try {
        const plainDate = Temporal.Instant.fromEpochMilliseconds(dateEpochMs).toZonedDateTimeISO('UTC').toPlainDate();
        const result = sign === 1
            ? plainDate.add(dur, { overflow: 'constrain' })
            : plainDate.subtract(dur, { overflow: 'constrain' });
        return result.toZonedDateTime('UTC').epochMilliseconds; // UTC midnight
    } catch {
        return null;
    }
}

/**
 * `datetime ± period → datetime`. Preserves the WALL-CLOCK across a DST boundary:
 * shift the wall-clock by the calendar span (month-end clamp), then re-resolve the resulting
 * wall-clock in the datetime's own zone via the shared resolver (so a spring-forward GAP → null and
 * a fall-back OVERLAP → the earlier instant — the resolver's fixed policy). Returns the resulting UTC-ms
 * INSTANT (the engine form; comparison-correct). `storedDatetime` is the raw `wallClock±oo:oo[Zone]`
 * / offset / `Z` form (the instant alone discarded the zone). `null` on malformed input or a gap.
 *
 * The anchor is read by THE parse, under `use`: it is a stored value or a published
 * literal, both valid when written, so its offset names its instant. What the span shifts is that
 * instant's wall-clock IN the zone — not the UTC face `Z` wrote, nor the face of an offset the zone
 * no longer has there.
 */
export function addPeriodToDatetime(storedDatetime: string, period: string, sign: 1 | -1): number | null {
    const anchor = parseDatetime(storedDatetime, null, calendarResolver, 'use');
    if (anchor === null) return null; // malformed, an offset its zone lacks, or zoneless
    // The zone the shifted wall-clock is re-resolved in: the named one, else the fixed offset.
    const zoneId = anchor.zone ?? (anchor.offset === 'Z' ? 'UTC' : anchor.offset);
    if (!zoneId) return null;
    const dur = toCalendarDuration(period);
    if (dur === null) return null;
    const wallClock = anchor.facesZone ? anchor.wallClock : instantToWallClock(anchor.instant, zoneId);
    if (wallClock === null) return null;
    let shifted: string;
    try {
        const pdt = Temporal.PlainDateTime.from(wallClock);
        const result = sign === 1
            ? pdt.add(dur, { overflow: 'constrain' })
            : pdt.subtract(dur, { overflow: 'constrain' });
        shifted = result.toString();
    } catch {
        return null;
    }
    // Re-resolve the shifted wall-clock in the same zone — one disambiguation policy (gap → null).
    return calendarResolver.wallClockToInstant(shifted, zoneId);
}

/**
 * `period ± period → period`. Symbolic `Temporal.Duration` add/subtract,
 * re-canonicalized (`P1M + P2M = P3M`; `P1M + P1D = P1M1D`). A subtraction whose units cannot be
 * balanced without a reference frame (e.g. `P1M − P1D`) → `null` (fail-closed, genuinely ambiguous).
 */
export function addPeriods(a: string, b: string, sign: 1 | -1): string | null {
    const da = toCalendarDuration(a);
    const db = toCalendarDuration(b);
    if (da === null || db === null) return null;
    // Component-wise symbolic sum — `Temporal.Duration.add` throws without a `relativeTo` for
    // calendar units (a month is non-uniform), and we want a SYMBOLIC result (`P1M + P2M = P3M`;
    // `P1M + P1D = P1M1D`). `Temporal.Duration.from` rejects mixed-sign components, so a genuinely
    // ambiguous subtraction (`P1M − P1D` → months:1, days:-1) → null (fail-closed).
    try {
        const result = Temporal.Duration.from({
            years: da.years + sign * db.years,
            months: da.months + sign * db.months,
            weeks: da.weeks + sign * db.weeks,
            days: da.days + sign * db.days,
        });
        return canonicalPeriodString(result); // zero → 'P0D', never 'PT0S'
    } catch {
        return null;
    }
}

/**
 * Whether a contract's datetime literal names an instant, judged as a WRITE judges a record value:
 * its zone exists and has the offset it states at that wall-clock (`reject`). The publish
 * path and the offline validator (`@zarel-ai/contract-validate`) inject this into expression
 * validation, so a literal that would evaluate to nothing is refused where it is written rather
 * than failing closed at every evaluation.
 */
export function datetimeLiteralNamesAnInstant(text: string): boolean {
    return resolveDatetimeLiteral(text, judgeResolver, 'reject') !== null;
}

// The resolver holds no state, so the judge reuses one.
const judgeResolver = createZoneResolver();

// ============================================================================
// THE ENGINE'S DATETIME SEAMS (ADR-0122 NG-002, NG-003, NG-B)
// ============================================================================
// What an `ExecutionContext` evaluating over records is handed, wired to this one backend: every
// evaluator — a write's computed fields and checks, a publication's check probe — takes them from
// here, so a datetime reads the same in each. The engine holds only the interfaces (QI-006, QI-007).

/** The `ExecutionContext.calendar` impl: `period` arithmetic over dates, datetimes and periods. Stateless. */
export const calendarArithmetic: CalendarArithmetic = { addPeriodToDate, addPeriodToDatetime, addPeriods };

/** The `ExecutionContext.resolvePeriod` impl — canonicalize a promoted period literal for `==`. */
export function resolvePeriod(raw: string): string | null {
    return normalizePeriodForStorage(raw);
}

/**
 * The `ExecutionContext.resolveDatetime` impl — resolves a promoted `DatetimeLiteralNode`'s RFC 9557
 * text to its instant, through the parse a stored value takes. A literal evaluated was
 * PUBLISHED, where its offset was held to its zone; it is read now as what it was written as,
 * whatever the zone's rules say today. Zoneless literals are a publish error; one that reaches here is
 * fail-safe null.
 */
export function resolveDatetime(raw: string): number | null {
    return resolveDatetimeLiteral(raw, judgeResolver, 'use');
}

/**
 * Canonicalize the `datetime` fields of a record to UTC-ms instants (the read-boundary sibling of
 * the engine's `canonicalizeTemporalFields` for dates). Stored values are always write-normalized to
 * an explicit zone or offset, so no tenant timezone is needed here. Never mutates the input; returns
 * it unchanged when there are no datetime fields.
 */
export function canonicalizeDatetimeFields(
    datetimeFieldNames: ReadonlySet<string>,
    data: Record<string, unknown>,
): Record<string, unknown> {
    if (datetimeFieldNames.size === 0) return data;
    const out: Record<string, unknown> = { ...data };
    for (const name of datetimeFieldNames) {
        if (Object.prototype.hasOwnProperty.call(out, name)) out[name] = datetimeStringToInstant((Object.prototype.hasOwnProperty.call(out, name) ? out[name] : undefined), judgeResolver);
    }
    return out;
}

export { zonedCivil, type ZonedCivil, type CivilMinute } from './zoned-civil.js';
