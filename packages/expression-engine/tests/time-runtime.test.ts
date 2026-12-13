// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-D QI-002 (runtime side) — the `time` algebra must EVALUATE correctly, not merely
 * type-check (ADR-0122 NG-D §2.5). Closure over deferral: an algebra that type-checks but
 * computes `NaN` is unfinished. With `time` fields canonicalized to ms-of-day at the
 * ExecutionContext boundary (`canonicalizeTimeFields`), `time − time` yields a real span,
 * `time ⋛ time` the correct boolean, and a promoted `TimeLiteral` compiles to its ms-of-day.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { compileExpression, type ExecutionContext } from '../src/expression-compiler';
import { analyzeTemporalExpression } from '../src/type-inference';
import { buildTypeScope } from '../src/type-scope';
import type { ValidatableEntity } from '../src/expression-validator';
import { canonicalizeTimeFields } from '../src/temporal';

const shifts: ValidatableEntity = {
    name: 'shifts',
    fields: [
        { name: 'opens', type: 'time' },
        { name: 'closes', type: 'time' },
    ],
};
const scope = buildTypeScope(shifts, [shifts]);
const TIME_FIELDS = new Set(['opens', 'closes']);

/** Compile the rewritten (literal-promoted) AST and evaluate over canonicalized time fields. */
function evalExpr(expr: string, raw: Record<string, unknown>): unknown {
    const { ast, errors } = analyzeTemporalExpression(parseExpression(expr), scope, 'computed');
    expect(errors).toEqual([]);
    const canonical = canonicalizeTimeFields(TIME_FIELDS, raw);
    const ctx: ExecutionContext = {
        field: (name) => canonical[name] ?? null,
        resolve: () => null,
        collection: () => [],
    };
    return compileExpression(ast)(ctx);
}

describe('NG-D time runtime evaluation (QI-002 runtime)', () => {
    it('time − time evaluates to the correct millisecond span, not NaN', () => {
        // 17:00:00 − 09:00:00 = 8h = 28_800_000 ms
        expect(evalExpr('closes - opens', { opens: '09:00:00', closes: '17:00:00' })).toBe(28_800_000);
    });

    it('time − time is signed (left earlier ⇒ negative)', () => {
        expect(evalExpr('opens - closes', { opens: '09:00:00', closes: '17:00:00' })).toBe(-28_800_000);
    });

    it('time ⋛ time evaluates to the correct boolean', () => {
        expect(evalExpr('closes > opens', { opens: '09:00:00', closes: '17:00:00' })).toBe(true);
        expect(evalExpr('opens > closes', { opens: '09:00:00', closes: '17:00:00' })).toBe(false);
        expect(evalExpr('opens == closes', { opens: '09:00:00', closes: '09:00:00' })).toBe(true);
    });

    it('a promoted time literal compiles to its milliseconds-of-day', () => {
        // opens (09:00:00 → 32_400_000) − '08:00:00' (28_800_000) = 3_600_000 (1h)
        expect(evalExpr('opens - \'08:00:00\'', { opens: '09:00:00' })).toBe(3_600_000);
        expect(evalExpr('opens == \'09:00:00\'', { opens: '09:00:00' })).toBe(true);
    });

    it('a fractional-second time evaluates at millisecond resolution', () => {
        expect(evalExpr('closes - opens', { opens: '09:00:00.000', closes: '09:00:00.500' })).toBe(500);
    });

    it('an unparseable / null time field propagates null (never NaN)', () => {
        expect(evalExpr('closes - opens', { opens: null, closes: '17:00:00' })).toBeNull();
    });
});
