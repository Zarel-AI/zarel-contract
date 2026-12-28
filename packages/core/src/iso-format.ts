// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Strict ISO-8601 format primitives (re-homed to L0 `core`).
 *
 * A leaf module (no intra-package imports) so every consumer of a pure date/time FORMAT
 * primitive shares ONE regex and ONE calendar/time-of-day validity check — no forked date
 * parsing. Lives in L0 `core` (not the expression engine) because the
 * field-type capability modules (`@zarel-ai/contract-model/field-types/types/*.ts`, L0) recognize
 * and normalize their own values here, and an L0 module may not import the L1 expression
 * engine. The engine keeps the temporal *arithmetic* authority (`dateToEpoch`,
 * `canonicalize*`); only these pure format primitives move down.
 */

/**
 * Strict ISO-8601: a full date `YYYY-MM-DD` or an ISO datetime with optional
 * fractional seconds and `Z`/±hh:mm offset. Deliberately narrower than
 * `Date.parse` (which accepts locale/ambiguous forms like `01/02/2026`), so a
 * non-ISO string is never mistaken for a date.
 *
 * Capture groups: 1=year, 2=month, 3=day, 4=whole time part (present iff a `T…`
 * time was given), 5=fractional seconds, 6=offset (`Z` or ±hh:mm, present iff an
 * explicit offset was given).
 */
export const STRICT_ISO_RE = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})?)?$/;

/**
 * A strict calendar date — `YYYY-MM-DD`, no time part. Used to
 * recognize a `date` literal (opposite a `date` operand) after the clean split, and
 * to reject a time-of-day on a `date` value at the write boundary.
 * Groups: 1=year, 2=month, 3=day.
 */
export const STRICT_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * A strict RFC-9557 / IXDTF datetime with a time-of-day and an OPTIONAL offset and/or
 * OPTIONAL IANA zone suffix:
 *   `2026-11-05T09:00:00[America/New_York]` · `2026-03-18T14:30:00Z` ·
 *   `2026-03-18T14:30:00-04:00[America/New_York]` · `2026-03-08T09:00:00` (zoneless)
 * Groups: 1=Y 2=M 3=D 4=h 5=m 6=s 7=frac 8=offset(`Z`/±hh:mm, if any) 9=zone bracket
 * 10=zone name (if any). A value is ZONED iff group 8 (offset) OR group 10 (zone) is
 * present; ZONELESS otherwise (→ resolved via the tenant timezone).
 */
export const STRICT_DATETIME_RE =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})?(\[([A-Za-z_][A-Za-z0-9_+\-/]*)\])?$/;

/** Days in a (1-based) month of the given year, honoring leap years. */
export function daysInMonth(y: number, mo: number): number {
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
}

/**
 * Arithmetic calendar validity for the `Y-M-D` components (month 1-12, day within
 * the month's true length incl. leap years). Arithmetic — not a `Date.UTC`
 * round-trip — because `Date.parse('2026-02-30')` silently ROLLS OVER to Mar 2
 * (the footgun this rejects) and `Date.UTC(99,…)` maps year 99 → 1999 (so years
 * `0000`-`0099` would misvalidate). The TIME/offset validity is left to the one
 * canonicalizer (`dateToEpoch`), which rejects e.g. hour 25 → NaN.
 */
export function isValidCalendarDate(y: number, mo: number, d: number): boolean {
    return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(y, mo);
}

/**
 * A strict time-of-day `HH:mm:ss` with an OPTIONAL fractional-second part of at most
 * three digits — millisecond precision. Zero-padded, 24-hour, no date,
 * no zone/offset. Deliberately DISJOINT from {@link STRICT_DATE_RE}/{@link STRICT_DATETIME_RE}
 * (both require a leading `YYYY-MM-DD`), so a bare time-of-day is never confused with a
 * date/datetime and vice versa. Sub-millisecond (`>3` fractional digits) is rejected —
 * the canonical unit is milliseconds-of-day, so a µs fraction would lose precision, and
 * we fail loud rather than truncate silently (stricter than `STRICT_DATETIME_RE`'s `\.\d+`).
 * Groups: 1=hh 2=mm 3=ss 4=fractional (incl. leading '.', if any).
 */
export const STRICT_TIME_RE = /^(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?$/;

/**
 * Range validity for the H:M:S components of a time-of-day (h 0-23, m 0-59, s 0-59).
 * Leap seconds (`ss=60`) are rejected — fail-loud, mirroring {@link isValidCalendarDate}'s
 * arithmetic check (not a `Date` round-trip, which would roll a bad time over silently).
 */
export function isValidTimeOfDay(h: number, m: number, s: number): boolean {
    return h >= 0 && h <= 23 && m >= 0 && m <= 59 && s >= 0 && s <= 59;
}

/**
 * The canonical engine unit for a `time`: milliseconds-of-day in `[0, 86_399_999]`. The
 * `LocalTime` analog of epoch-ms — pure, needs no zone/resolver (unlike a datetime instant).
 * `frac` is the regex's group 4 (e.g. `'.5'` → 500ms, `'.05'` → 50ms, `''` → 0).
 */
export function timeToMsOfDay(h: number, m: number, s: number, frac: string): number {
    const ms = frac ? Math.round(Number(frac) * 1000) : 0; // '.5' → 0.5 → 500
    return ((h * 60 + m) * 60 + s) * 1000 + ms;
}

/**
 * Render milliseconds-of-day back to the canonical `time` string: `HH:mm:ss` when the
 * fraction is zero, else `HH:mm:ss.fff` (exactly 3 digits). The `time` sibling of
 * {@link epochToISODate} — used to re-serialize a computed `type: time` result and, via
 * {@link normalizeTimeForStorage}, to canonicalize authored fractional widths. Returns
 * `null` for a non-finite / out-of-range input (fail-safe null, never a bad string).
 */
export function msOfDayToTimeString(ms: unknown): string | null {
    if (typeof ms !== 'number' || !Number.isInteger(ms) || ms < 0 || ms > 86_399_999) return null;
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60_000);
    const s = Math.floor((ms % 60_000) / 1000);
    const frac = ms % 1000;
    const p2 = (n: number): string => String(n).padStart(2, '0');
    const base = `${p2(h)}:${p2(m)}:${p2(s)}`;
    return frac === 0 ? base : `${base}.${String(frac).padStart(3, '0')}`;
}

/**
 * Render a UTC-millisecond epoch as the calendar day a `date` reads as: `YYYY-MM-DD`. The text of a
 * `date` value, as {@link msOfDayToTimeString} is the text of a `time`; both are what a person reads
 * and what a file states, never the engine's number. `null` for a non-finite input or a year outside
 * 0000-9999 (fail-safe null, never a bad string).
 */
export function epochToDateString(ms: unknown): string | null {
    if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
    const day = new Date(ms);
    const year = day.getUTCFullYear();
    if (Number.isNaN(year) || year < 0 || year > 9999) return null;
    return day.toISOString().slice(0, 10);
}

/**
 * Parse the WALL-CLOCK components of a stored/literal/`now()`-derived `datetime` string.
 * Reads the calendar + time-of-day parts via the shared {@link STRICT_DATETIME_RE}
 * — the SAME parser used for stored datetimes, literals, and the `instantToWallClock` result
 * of `now()` — so wall-clock extraction has exactly one code path (no `Temporal`).
 * The zone/offset (groups 8-10) is intentionally ignored: an extractor reads the wall-clock
 * face value, not the instant. Returns `null` for a value with no time-of-day (a bare
 * `YYYY-MM-DD` date is not a datetime) or a malformed string. `ms` is derived from the
 * fractional-second group (`.5` → 500), `0` when absent.
 */
export function parseWallClockParts(value: unknown): { year: number; month: number; day: number; hour: number; minute: number; second: number; ms: number } | null {
    if (typeof value !== 'string') return null;
    const m = STRICT_DATETIME_RE.exec(value.trim());
    if (!m) return null; // no time-of-day → not a datetime wall-clock
    const frac = m[7]; // e.g. '.5'
    return {
        year: Number(m[1]),
        month: Number(m[2]),
        day: Number(m[3]),
        hour: Number(m[4]),
        minute: Number(m[5]),
        second: Number(m[6]),
        ms: frac ? Math.round(Number(frac) * 1000) : 0,
    };
}

/**
 * A strict ISO-8601 CALENDAR period: `P` followed by ≥1 date component (`nY`/`nM`/`nW`/`nD`),
 * optional leading `-` for a signed span, and NO `T` time part. A `period` is
 * a calendar span (non-uniform length: a month is 28–31d; a day across DST is 23/24/25h); a
 * fixed-ms time span is the `duration`'s dimension, so `PT3H`/`P1MT2H` are rejected here — this
 * keeps `period` and `duration` disjoint (no coercion). `(?=\d)` requires at least one component
 * (rejects bare `P`). Disjoint from the date/datetime/time recognizers (they never start with `P`).
 * Component-level validity + canonicalization is done by `Temporal.Duration` at the write
 * boundary, where the `Temporal` polyfill is confined, not here.
 */
export const STRICT_PERIOD_RE = /^-?P(?=\d)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?$/;

/**
 * A strict ISO-8601 FIXED-LENGTH span: weeks, days, hours, minutes and seconds, each a whole
 * number, no sign, and no year or month — a year and a month have no fixed length, so a span that
 * names one is a calendar period, which this is not. A day is 24 hours here: the span is elapsed
 * time ending at an instant, not a day of the calendar. Each component group requires a digit, so
 * `P` and `PT` are refused.
 */
export const STRICT_FIXED_SPAN_RE = /^P(?=\d|T\d)(?:(\d+)W)?(?:(\d+)D)?(?:T(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/;

/**
 * The calendar periods a window limit counts since the start of: the tenant's current day, week
 * (ISO: it starts on Monday) or month. A period has no fixed length, so it is a name and never a span.
 */
export const CALENDAR_PERIODS = ['day', 'week', 'month'] as const;

/** A calendar period a window limit counts within. */
export type CalendarPeriod = typeof CALENDAR_PERIODS[number];

/**
 * The milliseconds a {@link STRICT_FIXED_SPAN_RE} span lasts, or `null` when `value` is not one or
 * lasts nothing (`PT0S`): a span is read as a window, and an empty window bounds nothing.
 */
export function fixedSpanMs(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const m = STRICT_FIXED_SPAN_RE.exec(value);
    if (!m) return null;
    const [weeks, days, hours, minutes, seconds] = [m[1], m[2], m[3], m[4], m[5]].map((g) => Number(g ?? 0)) as [number, number, number, number, number];
    const ms = ((((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000;
    return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}

/**
 * The signed milliseconds of a {@link STRICT_FIXED_SPAN_RE} span written with an optional leading sign
 * (`-PT24H`, `+P1D`, `PT1H`), or `null` when it is not one or lasts nothing. A `record.due` rule's offset.
 */
export function signedFixedSpanMs(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const unsigned = value.replace(/^[+-]/, '');
    const ms = fixedSpanMs(unsigned);
    return ms === null ? null : (value.startsWith('-') ? -ms : ms);
}

/**
 * Canonicalize a single `time` value to milliseconds-of-day, or `null` if it is not a
 * strict, in-range time-of-day. A `time` is zoneless/dateless, so this is
 * PURE — no `ZoneResolver` (contrast a `datetime` instant). Fail-closed and null-safe:
 * `null`/`undefined`, a non-string, an ill-formed or out-of-range time, or a
 * sub-millisecond fraction all yield `null` (never `NaN`). The pure format sibling of the
 * engine's `dateToEpoch`; shared by the `time` capability module's `normalizeLiteral`
 * (write) and the engine's `canonicalizeTimeFields` (eval boundary) — one time parser.
 */
export function timeToMs(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const m = STRICT_TIME_RE.exec(value.trim());
    if (!m) return null;
    const h = Number(m[1]), mm = Number(m[2]), s = Number(m[3]);
    if (!isValidTimeOfDay(h, mm, s)) return null;
    return timeToMsOfDay(h, mm, s, m[4] ?? '');
}
