// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Non-regression fixtures for the Batch-A temporal capability modules (ADR-0125 US3 / SC-004).
 *
 * A FROZEN oracle pins each module's behavior to what the concern packages did before the
 * relocation: `record-validation` TYPE_VALIDATORS (validate), `mcp-server` ZOD_BUILDERS
 * (zodSchema), `data-access` query-utils `storedTemporalSql`/`literalCast`/`normalizeTemporalLiteral`
 * (SqlComparable descriptor + normalizeLiteral), the registry temporal dimension, and the
 * `uniqueKey` metadatum. Equal output = a pure relocation, not a redesign.
 */
import type { FieldTypeModule, FieldView } from '../capabilities.js';
import type { FieldValidationError } from '../vocabulary.js';
import date from './date.js';
import datetime from './datetime.js';
import time from './time.js';
import period from './period.js';
import duration from './duration.js';

const view = (over: Partial<FieldView> = {}): FieldView => ({ name: 'f', ...over });
const err = (m: FieldTypeModule, value: unknown): FieldValidationError | null => m.Validatable.validate(view(), value);

describe('datetime module', () => {
    it('validate — accepts RFC-9557, rejects non-string / no-time', () => {
        expect(err(datetime, '2026-03-18T14:30:00Z')).toBeNull();
        expect(err(datetime, '2026-03-18T14:30:00')).toBeNull(); // zoneless accepted syntactically
        expect(err(datetime, '2026-11-05T09:00:00[America/New_York]')).toBeNull();
        expect(err(datetime, '2026-03-18')?.constraint).toBe('format');
        expect(err(datetime, 123)?.constraint).toBe('type');
        expect(err(datetime, 123)?.expected).toBe('string');
    });
    it('zodSchema — string base', () => {
        const z = datetime.ZodProducing.zodSchema();
        expect(z.safeParse('anything').success).toBe(true);
        expect(z.safeParse(123).success).toBe(false);
    });
    it('SqlComparable — instant/zoned; normalizeLiteral strips [Zone], requires offset', () => {
        expect(datetime.SqlComparable).toEqual(expect.objectContaining({ compareAs: 'instant', storedForm: 'zoned' }));
        expect(datetime.SqlComparable.normalizeLiteral('2026-03-18T14:30:00Z')).toBe('2026-03-18T14:30:00Z');
        expect(datetime.SqlComparable.normalizeLiteral('2026-11-05T09:00:00-05:00[America/New_York]')).toBe('2026-11-05T09:00:00-05:00');
        expect(datetime.SqlComparable.normalizeLiteral('2026-03-18T14:30:00')).toBeNull(); // zoneless → no-match
    });
    it('TemporalArithmetic instant; instant-uniqueness is the vocabulary uniqueKey metadatum', () => {
        expect(datetime.TemporalArithmetic).toEqual({ dimension: 'instant' });
        expect(datetime.meta.uniqueKey).toBe('instant');
    });
});

describe('date module', () => {
    it('validate — accepts calendar day + canonical round-trip; rejects invalid/time-bearing', () => {
        expect(err(date, '2026-01-01')).toBeNull();
        expect(err(date, '2026-01-01T00:00:00.000Z')).toBeNull(); // its own canonical form
        expect(err(date, '2026-02-30')?.constraint).toBe('format'); // calendar-invalid
        expect(err(date, '2026-01-01T09:00:00')?.constraint).toBe('format'); // has time-of-day
        expect(err(date, 123)?.constraint).toBe('type');
    });
    it('SqlComparable — instant/plain; normalizeLiteral → UTC-midnight ISO', () => {
        expect(date.SqlComparable).toEqual(expect.objectContaining({ compareAs: 'instant', storedForm: 'plain' }));
        expect(date.SqlComparable.normalizeLiteral('2026-01-01')).toBe('2026-01-01T00:00:00.000Z');
        expect(date.SqlComparable.normalizeLiteral('not-a-date')).toBeNull();
    });
    it('TemporalArithmetic instant; uniqueKey metadatum is text (not instant-keyed)', () => {
        expect(date.TemporalArithmetic).toEqual({ dimension: 'instant' });
        expect(date.meta.uniqueKey).toBe('text');
    });
});

describe('time module', () => {
    it('validate — strict HH:mm:ss[.fff], range-checked', () => {
        expect(err(time, '09:00:00')).toBeNull();
        expect(err(time, '09:00:00.500')).toBeNull();
        expect(err(time, '25:00:00')?.constraint).toBe('format');
        expect(err(time, '9:00:00')?.constraint).toBe('format'); // not zero-padded
        expect(err(time, 123)?.constraint).toBe('type');
    });
    it('SqlComparable — text/text; normalizeLiteral canonicalizes fractional width', () => {
        expect(time.SqlComparable).toEqual(expect.objectContaining({ compareAs: 'text', storedForm: 'text' }));
        expect(time.SqlComparable.normalizeLiteral('09:00:00.5')).toBe('09:00:00.500');
        expect(time.SqlComparable.normalizeLiteral('09:00:00')).toBe('09:00:00');
        expect(time.SqlComparable.normalizeLiteral('25:00:00')).toBeNull();
    });
    it('TemporalArithmetic time-of-day (no calendarShift)', () => {
        expect(time.TemporalArithmetic).toEqual({ dimension: 'time-of-day' });
    });
});

describe('period module', () => {
    it('validate — pure-calendar span, no time part', () => {
        expect(err(period, 'P1M')).toBeNull();
        expect(err(period, 'P1Y2M3D')).toBeNull();
        expect(err(period, 'PT3H')?.constraint).toBe('format'); // time part → duration, not period
        expect(err(period, 'P')?.constraint).toBe('format'); // no component
        expect(err(period, 123)?.constraint).toBe('type');
    });
    it('no SqlComparable; TemporalArithmetic calendar-span', () => {
        expect(period).not.toHaveProperty('SqlComparable');
        expect(period.TemporalArithmetic).toEqual({ dimension: 'calendar-span' });
    });
});

describe('duration module', () => {
    it('validate — number-backed (milliseconds)', () => {
        expect(err(duration, 1000)).toBeNull();
        expect(err(duration, '1000')?.constraint).toBe('type');
        expect(err(duration, '1000')?.expected).toBe('number');
    });
    it('zodSchema — numeric base + layered constraints', () => {
        const z = duration.ZodProducing.zodSchema(view({ constraints: { minimum: 0, maximum: 1000 } }));
        expect(z.safeParse(500).success).toBe(true);
        expect(z.safeParse(-1).success).toBe(false);
        expect(z.safeParse(2000).success).toBe(false);
        expect(z.safeParse('x').success).toBe(false);
    });
    it('SqlComparable numeric (not instant); TemporalArithmetic span', () => {
        // Was `SqlComparable === undefined`, and that assertion was correct while the capability
        // meant "how does a TEMPORAL compare in SQL". It now also carries the ordering discipline
        // for non-temporal scalars, and `duration` is millisecond-backed: ordered as a number, not
        // as an instant and not as text. Text is what it got before, so a duration column sorted
        // lexicographically like every other number column did.
        expect(duration.SqlComparable?.compareAs).toBe('numeric');
        // The complement that matters: a span is NOT an instant, so it must never pick up the
        // `::timestamptz` cast that `date`/`datetime` order by.
        expect(duration.SqlComparable?.compareAs).not.toBe('instant');
        expect(duration.TemporalArithmetic).toEqual({ dimension: 'span' });
    });
});

// Detailed NG-001/NG-D write-normalizer coverage, relocated with the normalizers from
// expression-engine/temporal.ts into the date/time modules (ADR-0125 §D4). The modules expose
// the write-normalizer as SqlComparable.normalizeLiteral.
describe('date/time write-normalizer (NG-001 / NG-D)', () => {
    const normDate = date.SqlComparable.normalizeLiteral;
    const normTime = time.SqlComparable.normalizeLiteral;

    it('date: rejects a time/offset-bearing value (calendar-only, NG-003)', () => {
        expect(normDate('2026-01-01T09:00:00-03:00')).toBeNull();
        expect(normDate('2026-01-01T09:00:00.123+05:30')).toBeNull();
        expect(normDate('2026-06-15T12:00:00Z')).toBeNull();
        expect(normDate('2026-01-01T09:00:00')).toBeNull(); // zoneless datetime
    });
    it('date: date-only → UTC midnight; calendar-invalid → null; leap-day handling', () => {
        expect(normDate('2026-01-01')).toBe('2026-01-01T00:00:00.000Z');
        expect(normDate('2026-12-31')).toBe('2026-12-31T00:00:00.000Z');
        expect(normDate('2026-02-30')).toBeNull(); // rolled-over footgun
        expect(normDate('2026-13-01')).toBeNull(); // month 13
        expect(normDate('2026-01-00')).toBeNull(); // day 0
        expect(normDate('2026-01-01T25:00:00Z')).toBeNull(); // hour 25
        expect(normDate('01/02/2026')).toBeNull(); // locale form
        expect(normDate('2026-1-1')).toBeNull(); // non-strict padding
        expect(normDate('2028-02-29')).toBe('2028-02-29T00:00:00.000Z'); // 2028 leap
        expect(normDate('2026-02-29')).toBeNull(); // 2026 common
    });
    it('date: null-safe + idempotent (canonical UTC-midnight round-trips)', () => {
        for (const bad of [null, undefined, '', '   ', 172800000, {}]) {
            expect(normDate(bad as unknown)).toBeNull();
        }
        const once = normDate('2026-01-01') as string;
        expect(once).toBe('2026-01-01T00:00:00.000Z');
        expect(normDate(once)).toBe(once);
    });
    it('time: every spelling of one clock time → one canonical form; idempotent; fail-closed', () => {
        expect(normTime('09:00:00.5')).toBe('09:00:00.500');
        expect(normTime('09:00:00.50')).toBe('09:00:00.500');
        expect(normTime('09:00:00.500')).toBe('09:00:00.500');
        expect(normTime('09:00:00.000')).toBe('09:00:00'); // zero fraction dropped
        expect(normTime('09:00:00')).toBe('09:00:00');
        const once = normTime('14:15:30.5') as string;
        expect(once).toBe('14:15:30.500');
        expect(normTime(once)).toBe('14:15:30.500');
        for (const bad of ['25:00:00', '9:0:0', '12:00:00.1234', 'x', null, undefined, 42]) {
            expect(normTime(bad as unknown)).toBeNull();
        }
    });
});
