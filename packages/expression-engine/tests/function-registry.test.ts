// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-002 function-library gates + behavior.
 *
 * QI-001 registry exhaustiveness (signature ↔ impl parity)
 * QI-002 overload resolution + full-catalog accept/reject algebra (incl. dimension-preserving scalars)
 * QI-003 clock is checks-only (surface gate, both directions)
 * QI-005 wall-clock operand restriction (field/literal/now() pass; computed/nested reject)
 * + behavioral: clock, extractors, casts, constructors.
 * (QI-004 determinism lives in the record-service builder tests; QI-006 in the polyfill import gate.)
 */
import { createRecordContext, parseExpression } from '@zarel-ai/expression-core';
import { compileExpression, type ExecutionContext } from '../src/expression-compiler.js';
import {
    analyzeTemporalExpression,
    inferExpressionType,
    type ExpressionType,
    type ExpressionSurface,
} from '../src/type-inference.js';
import { buildTypeScope } from '../src/type-scope.js';
import type { ValidatableEntity } from '../src/expression-validator.js';
import { FUNCTION_REGISTRY, resolveSignature, resolveRuntimeSignature } from '../src/function-registry.js';
import { dateToEpoch } from '../src/temporal.js';

const ENTITY: ValidatableEntity = {
    name: 'appointment',
    fields: [
        { name: 'starts_at', type: 'datetime' },
        { name: 'hire_date', type: 'date' },
        { name: 'clock_time', type: 'time' },
        { name: 'n', type: 'number' },
        { name: 'dur', type: 'duration' },
        { name: 'per', type: 'period' },
        { name: 'txt', type: 'string' },
    ],
};
const scope = buildTypeScope(ENTITY, [ENTITY]);

const typeOf = (expr: string): ExpressionType => inferExpressionType(parseExpression(expr), scope);
const errorsOf = (expr: string, surface: ExpressionSurface = 'check'): string[] =>
    analyzeTemporalExpression(parseExpression(expr), scope, surface).errors;

// A UTC-only fake wall-clock/zone seam set — enough to exercise the engine without the polyfill.
function ctxFor(fields: Record<string, unknown>, raw: Record<string, string>, clock?: number): ExecutionContext {
    return {
        field: (name) => fields[name] ?? null,
        resolve: () => null,
        collection: () => [],
        rawDatetime: (name) => raw[name] ?? null,
        // A named zone read as UTC: the fake stands in for the resolver, and `datetime()` names its zone.
        resolveDatetime: (raw) => (raw.endsWith(']') ? Date.parse(`${raw.replace(/\[[^\]]+\]$/, '')}Z`) : null),
        resolvePeriod: (r) => r,
        tenantZone: () => 'UTC',
        instantToWallClock: (instant, zone) => (zone ? new Date(instant).toISOString().slice(0, 23) : null),
        ...(clock !== undefined ? { clock: () => clock } : {}),
    };
}

function evalExpr(expr: string, ctx: ExecutionContext): unknown {
    const { ast } = analyzeTemporalExpression(parseExpression(expr), scope, 'check');
    return compileExpression(ast)(ctx);
}

describe('QI-001 registry exhaustiveness', () => {
    it('every signature has a callable impl', () => {
        for (const [, sigs] of FUNCTION_REGISTRY) {
            expect(sigs.length).toBeGreaterThan(0);
            for (const sig of sigs) expect(typeof sig.impl).toBe('function');
        }
    });

    it('every signature resolves to itself by its own param types (publish + runtime parity)', () => {
        for (const [name, sigs] of FUNCTION_REGISTRY) {
            for (const sig of sigs) {
                const res = resolveSignature(name, sig.params);
                expect(res.kind).toBe('ok');
                // Runtime resolution finds an impl at that arity + wall-clock discriminator.
                const rt = resolveRuntimeSignature(
                    { type: 'Call', callee: name, args: [], wallClockOperand: sig.requiresWallClockOperand },
                    sig.params.length,
                );
                expect(rt).toBeDefined();
            }
        }
    });
});

describe('QI-002 overload resolution + catalog algebra', () => {
    it.each<[string, ExpressionType]>([
        // dimension-preserving scalars (SC-007 non-regression)
        ['abs(dur)', 'duration'],
        ['abs(n)', 'number'],
        ['max(hire_date, hire_date)', 'date'],
        ['min(clock_time, clock_time)', 'time'],
        ['min(starts_at, starts_at)', 'datetime'],
        // extractors
        ['year(hire_date)', 'number'],
        ['month(starts_at)', 'number'],
        ['weekday(hire_date)', 'number'],
        ['hour(clock_time)', 'number'],
        ['second(starts_at)', 'number'],
        // casts + constructors
        ['date(starts_at)', 'date'],
        ['date(2026, 3, 14)', 'date'],
        ['time(starts_at)', 'time'],
        ['time(9, 30, 0)', 'time'],
        ['time(9, 30, 0, 500)', 'time'],
        ['datetime(hire_date, clock_time)', 'datetime'],
        ['period(0, 1, 0, 0)', 'period'],
        ['duration(0, 1, 30, 0)', 'duration'],
    ])('accepts %s → %s', (expr, expected) => {
        expect(errorsOf(expr)).toEqual([]);
        expect(typeOf(expr)).toBe(expected);
    });

    it.each<[string]>([
        ['year("txt")'],               // wrong arg type
        ['hour(hire_date)'],           // date has no hour overload
        ['year(clock_time)'],          // time has no year overload
        ['date(1, 2)'],                // no arity-2 overload
        ['duration(1, 2, 3)'],         // ctor is arity-4
        ['bogus(n)'],                  // unknown function
        ['hour(nonexistent_field)'],   // F1: an unknown-typed arg must NOT wildcard-bind the time row
        ['year(nonexistent_field)'],   // F1: strict resolution → publish error, not silent garbage
    ])('rejects %s at publish', (expr) => {
        expect(errorsOf(expr).length).toBeGreaterThan(0);
    });

    // F3 / SC-007 — the dimension-preserving scalars stay PERMISSIVE on argument type (exactly the
    // pre-NG-002 behavior): a mixed/period min-max is NOT a publish error (it types to unknown/period
    // and evaluates numerically), so idioms like `max(duration, 0)` keep publishing.
    it.each<[string]>([
        ['max(dur, n)'],          // mixed duration+number clamp idiom — permissive (was regressing)
        ['min(dur, n)'],
        ['max(per, per)'],        // period min/max stays permissive (pre-existing behavior)
        ['abs(txt)'],             // abs of a string stays permissive (pre-existing)
    ])('does NOT publish-error on the permissive scalar %s (non-regression)', (expr) => {
        expect(errorsOf(expr)).toEqual([]);
    });
});

describe('QI-003 clock is checks-only', () => {
    it('now()/today() type under a check', () => {
        expect(errorsOf('starts_at > now()', 'check')).toEqual([]);
        expect(typeOf('now()')).toBe('datetime');
        expect(errorsOf('hire_date == today()', 'check')).toEqual([]);
    });
    it('now()/today() are a publish error in a computed field', () => {
        expect(errorsOf('now()', 'computed').join(' ')).toMatch(/only available in checks/);
        expect(errorsOf('today()', 'computed').join(' ')).toMatch(/only available in checks/);
    });
});

describe('QI-005 wall-clock operand restriction', () => {
    it('accepts a datetime field, a datetime literal, and now()', () => {
        expect(errorsOf('hour(starts_at)')).toEqual([]);
        expect(errorsOf('hour(\'2026-03-18T14:30:00Z\')')).toEqual([]);
        expect(errorsOf('hour(now())', 'check')).toEqual([]);
    });
    it('rejects a computed/nested/conditional datetime operand', () => {
        // `starts_at + 'P1D'` is a calendar-op datetime (not a field/literal/now).
        expect(errorsOf('hour(starts_at + \'P1D\')').join(' ')).toMatch(/datetime field|datetime literal|now\(\)/);
        // A min() over datetimes is a computed datetime.
        expect(errorsOf('hour(min(starts_at, starts_at))').length).toBeGreaterThan(0);
        // A conditional datetime.
        expect(errorsOf('day(true ? starts_at : starts_at)').length).toBeGreaterThan(0);
    });
});

describe('behavioral — clock', () => {
    const T = Date.UTC(2026, 6, 6, 15, 30, 0); // 2026-07-06T15:30:00Z
    it('now() is the clock instant; comparisons work', () => {
        expect(evalExpr('now()', ctxFor({}, {}, T))).toBe(T);
        const past = ctxFor({ starts_at: T - 1000 }, {}, T);
        const future = ctxFor({ starts_at: T + 1000 }, {}, T);
        expect(evalExpr('starts_at > now()', past)).toBe(false);
        expect(evalExpr('starts_at > now()', future)).toBe(true);
    });
    it('today() is the tenant-TZ calendar day of the clock', () => {
        expect(evalExpr('today()', ctxFor({}, {}, T))).toBe(dateToEpoch('2026-07-06'));
    });
    it('now() with no clock throws (computed backstop)', () => {
        expect(() => evalExpr('now()', ctxFor({}, {}))).toThrow(/checks/);
    });
});

describe('behavioral — extractors, casts, constructors', () => {
    const raw = { starts_at: '2026-03-18T14:30:45-04:00[America/New_York]' };
    const ctx = ctxFor({ hire_date: dateToEpoch('2026-03-14'), clock_time: 34_200_000 /* 09:30 */ }, raw);

    it('extracts calendar parts of a date field', () => {
        expect(evalExpr('year(hire_date)', ctx)).toBe(2026);
        expect(evalExpr('month(hire_date)', ctx)).toBe(3);
        expect(evalExpr('day(hire_date)', ctx)).toBe(14);
    });
    it('extracts wall-clock parts of a datetime field (pure parse of the raw string)', () => {
        expect(evalExpr('hour(starts_at)', ctx)).toBe(14);
        expect(evalExpr('minute(starts_at)', ctx)).toBe(30);
        expect(evalExpr('second(starts_at)', ctx)).toBe(45);
        expect(evalExpr('year(starts_at)', ctx)).toBe(2026);
    });
    // A zoned literal's wall-clock is the instant it names, rendered in its zone, through the
    // `instantToWallClock` seam — so an aggregation's row context has to carry that seam too, or
    // the same extractor answers null inside `sum(…)` and a value outside it.
    it('reads a zoned datetime literal\'s wall-clock inside an aggregation row as outside it', () => {
        const hourOf = (row: ExecutionContext): unknown => evalExpr('hour(\'2026-03-18T14:30:00[America/New_York]\')', row);
        expect([hourOf(ctx), hourOf(createRecordContext({}, ctx))]).toEqual([14, 14]);
    });
    // An aggregation's row context forwards EVERY seam of the evaluation it runs in except the
    // primary record's own raw datetime: `now()` and `today()` inside `sum(…)` / `count(…)` are the
    // check's clock in the tenant's zone, as outside it. They threw there — the row context carried
    // no clock — so a check that counted rows `where due_at < now()` failed every write it guarded.
    it('reads the clock and the tenant zone inside an aggregation row as outside it', () => {
        const clocked = ctxFor({}, {}, Date.parse('2026-03-18T14:30:00Z'));
        const inRow = createRecordContext({}, clocked);
        expect([evalExpr('hour(now())', inRow), evalExpr('today()', inRow)])
            .toEqual([evalExpr('hour(now())', clocked), evalExpr('today()', clocked)]);
        expect(evalExpr('hour(now())', clocked)).toBe(14);
    });
    describe('now(zone) / today(zone) read the clock in the zone a value names', () => {
        // A zone-aware fake of the one polyfill seam: Intl stands in for the resolver, and an invalid zone throws → null.
        const zoned: ExecutionContext['instantToWallClock'] = (instant, zone) => {
            if (!zone) return null;
            try {
                const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
                    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
                }).formatToParts(instant).map(x => [x.type, x.value]));
                return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
            } catch { return null; }
        };
        const at = (txt: unknown): ExecutionContext => ({
            ...ctxFor({ txt }, {}, Date.parse('2026-07-06T12:00:00Z')), instantToWallClock: zoned, tenantZone: () => 'UTC',
        });
        it('publishes under checks and is refused in a computed field', () => {
            expect(errorsOf('hour(now(txt))')).toEqual([]);
            expect(errorsOf('weekday(now(txt))')).toEqual([]);
            expect(errorsOf('today(txt) == today()')).toEqual([]);
            expect(errorsOf('hour(now(txt))', 'computed').join(' ')).toMatch(/only available in checks/);
            expect(errorsOf('hour(now(n))').join(' ')).toMatch(/no matching overload/);
        });
        it('reads hour, weekday and today in the named zone, and now() in the tenant zone', () => {
            const mexico = at('America/Mexico_City');
            expect(evalExpr('hour(now(txt))', mexico)).toBe(6);
            expect(evalExpr('hour(now())', mexico)).toBe(12);
            expect(evalExpr('hour(now(txt))', at('Pacific/Kiritimati'))).toBe(2); // +14: 02:00 next day
            expect(evalExpr('weekday(now(txt))', at('Pacific/Kiritimati'))).toBe(2); // Tuesday; UTC is Monday
            expect(evalExpr('today(txt)', at('Pacific/Kiritimati'))).toBe(dateToEpoch('2026-07-07'));
            expect(evalExpr('today()', at('Pacific/Kiritimati'))).toBe(dateToEpoch('2026-07-06'));
        });
        it.each([[null], [''], ['Not/AZone'], [42]])('throws (the check refuses) on the zone %j', (zone) => {
            const c = at(zone);
            for (const e of ['hour(now(txt))', 'weekday(now(txt))', 'today(txt)', 'now(txt)']) {
                expect(() => evalExpr(e, c)).toThrow(/missing zone|not an IANA name/);
            }
        });
    });
    it('extracts hour/minute of a time field', () => {
        expect(evalExpr('hour(clock_time)', ctx)).toBe(9);
        expect(evalExpr('minute(clock_time)', ctx)).toBe(30);
    });
    it('casts datetime → date / time (wall-clock)', () => {
        expect(evalExpr('date(starts_at)', ctx)).toBe(dateToEpoch('2026-03-18'));
        expect(evalExpr('time(starts_at)', ctx)).toBe(((14 * 60 + 30) * 60 + 45) * 1000);
    });
    it('constructs date / time / duration / period', () => {
        expect(evalExpr('date(2026, 3, 14)', ctx)).toBe(dateToEpoch('2026-03-14'));
        expect(evalExpr('time(9, 30, 0)', ctx)).toBe(34_200_000);
        expect(evalExpr('time(9, 30, 0, 500)', ctx)).toBe(34_200_500);
        expect(evalExpr('duration(0, 1, 30, 0)', ctx)).toBe(5_400_000);
        expect(evalExpr('period(0, 1, 0, 0)', ctx)).toBe('P1M');
    });
    it('constructs datetime in the tenant zone (fail-closed with no zone)', () => {
        expect(evalExpr('datetime(hire_date, clock_time)', ctx)).toBe(Date.parse('2026-03-14T09:30:00Z'));
        const noZone = { ...ctx, tenantZone: (): null => null };
        expect(evalExpr('datetime(hire_date, clock_time)', noZone)).toBeNull();
    });
    it('rejects an invalid constructor input (fail-safe null)', () => {
        expect(evalExpr('date(2026, 2, 30)', ctx)).toBeNull();
        expect(evalExpr('time(25, 0, 0)', ctx)).toBeNull();
    });
    it('F0: date() with a 2-digit year yields that year, not the 1900s', () => {
        expect(evalExpr('date(50, 1, 1)', ctx)).toBe(dateToEpoch('0050-01-01'));
        expect(evalExpr('date(7, 3, 4)', ctx)).toBe(dateToEpoch('0007-03-04'));
    });
    it('F2: period() builds a uniformly-negative span; rejects mixed sign', () => {
        expect(evalExpr('period(-1, 0, 0, 0)', ctx)).toBe('-P1Y');   // resolvePeriod is identity in this ctx
        expect(evalExpr('period(0, -1, 0, -2)', ctx)).toBe('-P1M2D');
        expect(evalExpr('period(1, 0, 0, -1)', ctx)).toBeNull();     // mixed sign → fail-closed
    });
    it('F3: mixed dimension-preserving scalars evaluate (permissive, non-regression)', () => {
        expect(evalExpr('max(dur, 0)', { ...ctx, field: (n) => (n === 'dur' ? -5 : null) })).toBe(0);
        expect(evalExpr('min(dur, 100)', { ...ctx, field: (n) => (n === 'dur' ? 42 : null) })).toBe(42);
    });
});
