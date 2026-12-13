// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-B QI-002 (runtime, engine-routing side) — the `CalendarOp`/`PeriodLiteral` compile cases
 * route to the injected `CalendarArithmetic` resolver, dispatching on `leftKind`, reading a
 * `datetime` operand's RAW form, canonicalizing a period literal for structural `==`, and summing
 * periods symbolically. Uses a STUB resolver (the real polyfill-backed math is tested in
 * `@zarel-ai/temporal-zones`).
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { compileExpression, type ExecutionContext } from '../src/expression-compiler';
import { analyzeTemporalExpression } from '../src/type-inference';
import { buildTypeScope } from '../src/type-scope';
import type { ValidatableEntity } from '../src/expression-validator';
import type { CalendarArithmetic } from '../src/zone-resolver';

const ent: ValidatableEntity = {
    name: 'subs',
    fields: [
        { name: 'span', type: 'period' },
        { name: 'span2', type: 'period' },
        { name: 'due', type: 'date' },
        { name: 'appt', type: 'datetime' },
        { name: 'lines', type: 'reference[]', references: 'subs' },
    ],
};
const scope = buildTypeScope(ent, [ent]);

// A stub resolver recording its calls; deterministic sentinel outputs.
function stubCalendar(calls: string[]): CalendarArithmetic {
    return {
        addPeriodToDate: (epoch, period, sign): number => { calls.push(`date:${epoch}:${period}:${sign}`); return epoch + (sign === 1 ? 1 : -1); },
        addPeriodToDatetime: (raw, period, sign): number => { calls.push(`dt:${raw}:${period}:${sign}`); return 1000 + (sign === 1 ? 1 : -1); },
        addPeriods: (a, b, sign): string => { calls.push(`per:${a}:${b}:${sign}`); return sign === 1 ? `${a}+${b}` : `${a}-${b}`; },
    };
}

function evalExpr(expr: string, fields: Record<string, unknown>, opts: Partial<ExecutionContext> = {}): { out: unknown; calls: string[] } {
    const calls: string[] = [];
    const { ast, errors } = analyzeTemporalExpression(parseExpression(expr), scope, 'computed');
    expect(errors).toEqual([]);
    const ctx: ExecutionContext = {
        field: (n) => fields[n] ?? null,
        resolve: () => null,
        collection: (n) => (fields[n] as Record<string, unknown>[]) ?? [],
        calendar: stubCalendar(calls),
        resolvePeriod: (raw) => raw.replace('P0Y1M', 'P1M'), // stub canonicalization
        rawDatetime: (n) => (fields[`__raw_${n}`] as string) ?? null,
        ...opts,
    };
    return { out: compileExpression(ast)(ctx), calls };
}

describe('NG-B period runtime routing (QI-002 runtime)', () => {
    it('date + period → addPeriodToDate(epoch, period, +1)', () => {
        const { out, calls } = evalExpr('due + span', { due: 500, span: 'P1M' });
        expect(out).toBe(501);
        expect(calls).toContain('date:500:P1M:1');
    });

    it('datetime + period reads the RAW datetime and returns an instant', () => {
        const { out, calls } = evalExpr('appt + span', { appt: 1_700_000_000_000, __raw_appt: '2026-03-07T09:00:00-05:00[America/New_York]', span: 'P1D' });
        expect(out).toBe(1001); // stub instant
        expect(calls).toContain('dt:2026-03-07T09:00:00-05:00[America/New_York]:P1D:1');
    });

    it('period − period → addPeriods(a, b, -1)', () => {
        const { out, calls } = evalExpr('span - span2', { span: 'P3M', span2: 'P1M' });
        expect(out).toBe('P3M-P1M');
        expect(calls).toContain('per:P3M:P1M:-1');
    });

    it('a period literal in == is canonicalized (resolvePeriod) → structural compare', () => {
        expect(evalExpr('span == \'P0Y1M\'', { span: 'P1M' }).out).toBe(true);  // 'P0Y1M' → 'P1M'
        expect(evalExpr('span == \'P2M\'', { span: 'P1M' }).out).toBe(false);
    });

    it('sum(period) accumulates symbolically via addPeriods, never string-concat', () => {
        const { out } = evalExpr('lines.sum(span)', { lines: [{ span: 'P1M' }, { span: 'P2M' }, { span: 'P3M' }] });
        expect(out).toBe('P1M+P2M+P3M'); // stub concatenation proves addPeriods was used (not numeric +)
    });

    it('a null period operand propagates null', () => {
        expect(evalExpr('due + span', { due: 500, span: null }).out).toBeNull();
    });

    it('period arithmetic INSIDE an aggregation works (createRecordContext forwards calendar — code-review #1)', () => {
        // sum(rows.span + rows.span2): each row's CalendarOp needs ctx.calendar in the SUB-context.
        // Before the fix the sub-context dropped `calendar` → the inner op returned null → sum → 0.
        const { out } = evalExpr('lines.sum(span + span2)', { lines: [{ span: 'P1M', span2: 'P1D' }] });
        expect(out).toBe('P1M+P1D'); // stub addPeriods('P1M','P1D',1) → non-null proves the seam is present
    });
});
