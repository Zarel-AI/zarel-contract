// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * T034 / QI-004 — the computed mirror carries a LIST, asserted directly
 * (spec `20260818-132747-closed-set-field-type`).
 *
 * WHY THIS TEST EXISTS AT ALL, which is the part worth keeping. `clients.allowed_environments`
 * is a computed mirror of `plan.allowed_environments` (`strategy: read`), and it is the input
 * to a fail-closed authorization decision. Decision D2 of this spec declined to teach the
 * expression grammar a list type: `fieldTypeToExpressionType`'s `default` already maps every
 * json-backed type — `reference[]` included — to `unknown`, so a passthrough mirror compiles
 * and publishes with no grammar work. That was measured, not assumed (research §2, mutant M1).
 *
 * The COST of that decision, accepted and written down at the time: nothing type-checks the
 * mirror. Research §2 also measured that a field declared `boolean` computing a string
 * publishes clean — there was no declared-versus-inferred check on computed fields anywhere
 * (NG-004). So if the grammar ever coerced a member value to text on its way through, the
 * mirror would degrade from `['dev','prod']` to `"dev,prod"` and the FIRST thing to notice
 * would be a customer being denied an environment their plan allows.
 *
 * NG-004 SHIPPED since, and `enum[]` was given a type of its own (`string-set`), so the
 * declared-versus-inferred check now types this mirror on both sides and would refuse one that
 * computed text. That is a publish-time claim about the EXPRESSION; it says nothing about the
 * VALUE the evaluator hands back, and the assertion below is still the only thing standing
 * between a coerced member value and a denied customer.
 *
 * Hence: assert the shape at the seam, rather than rely on a check that does not reach it.
 */

import { parseExpression } from '@zarel-ai/expression-core';
import { compileExpression } from '../src/expression-compiler';
import type { ExecutionContext } from '../src/expression-compiler';

/** The mirror's expression, verbatim from a shipped contract's mirror. */
const MIRROR = 'plan.allowed_environments';

function ctxWithPlan(planRow: Record<string, unknown> | null): ExecutionContext {
    return {
        field: () => null,
        resolve: (entity) => (entity === 'plan' ? planRow : null),
        collection: () => [],
    };
}

describe('the computed mirror carries a list, not text', () => {
    it('a member navigation over a list value yields THE LIST', () => {
        const fn = compileExpression(parseExpression(MIRROR));
        const value = fn(ctxWithPlan({ allowed_environments: ['dev', 'prod'] }));

        expect(Array.isArray(value)).toBe(true);
        expect(value).toEqual(['dev', 'prod']);
        // Explicit, because this is the exact degradation the assertion exists for: a
        // stringified list is truthy, iterable and `.includes('prod')`-friendly, so an
        // authorization check built on it keeps working while answering wrongly.
        expect(typeof value).not.toBe('string');
    });

    it('ORDER survives — two orderings are two values, and the mirror must not sort', () => {
        const fn = compileExpression(parseExpression(MIRROR));
        expect(fn(ctxWithPlan({ allowed_environments: ['prod', 'dev'] }))).toEqual(['prod', 'dev']);
    });

    it('an EMPTY list survives as an empty list, not as null', () => {
        // `[]` means deny-all and is a legitimate authored value; collapsing it to null here
        // would hand the read path the absent-versus-empty confusion FR-008 forbids.
        const fn = compileExpression(parseExpression(MIRROR));
        const value = fn(ctxWithPlan({ allowed_environments: [] }));
        expect(Array.isArray(value)).toBe(true);
        expect(value).toEqual([]);
    });

    it('an unresolvable plan reference yields null — never an empty list', () => {
        // The distinction the read path needs: "no plan" is not "a plan that allows nothing".
        const fn = compileExpression(parseExpression(MIRROR));
        expect(fn(ctxWithPlan(null))).toBeNull();
    });
});
