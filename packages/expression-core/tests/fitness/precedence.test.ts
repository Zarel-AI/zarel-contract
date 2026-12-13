// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-008 — the historical defect classes stay fixed (spec task T017).
 *
 * Three DISTINCT assertions, deliberately not conflated into one "precedence works" test. Each
 * pins a defect the shipped grammar actually has or had, and each fails for its own reason:
 *
 *  1. `1 == 1 or 2 < 1` must EVALUATE true — the plan-cap grouping regression.
 *  2. `not flag == true` must GROUP as `not (flag == true)` — the negation trap. The shipped
 *     parser groups it as `(not flag) == true`, which type-checks and means the opposite.
 *  3. `a < b < c` must be REJECTED at parse — chained comparison. The shipped parser accepts it
 *     and silently builds a left-associative chain that compares a boolean against a number.
 *
 * Assertions 2 and 3 are the two places the new parser diverges from the old BY DESIGN, which is
 * exactly why they live here and not in the QI-002 equivalence corpus.
 */

import { createCompiler } from '../../src/compiler.js';
import { parseExpression } from '../../src/parser.js';
import type { CompilerPorts, ExecutionContext } from '../../src/ports.js';

/** Ports for expressions with no `Call` and no `CalendarOp` — both would be a test bug. */
const PORTS: CompilerPorts = {
    resolveFunction: () => undefined,
    classifyCalendarAnchor: () => { throw new Error('no CalendarOp is expected in these fixtures'); },
    // No coded-magnitude values in this suite; the port is required so that is stated.
    codedMagnitude: null,
};

const compile = createCompiler(PORTS);

const contextOf = (record: Record<string, unknown>): ExecutionContext => ({
    field: (name) => record[name] ?? null,
    resolve: () => null,
    collection: () => [],
});

const evaluate = (text: string, record: Record<string, unknown> = {}): unknown =>
    compile(parseExpression(text))(contextOf(record));

describe('QI-008 precedence and grouping', () => {
    it('groups `or` looser than comparison — `1 == 1 or 2 < 1` evaluates true (plan-cap regression)', () => {
        expect(evaluate('1 == 1 or 2 < 1')).toBe(true);

        // The shape, not only the value: `or` must be the ROOT. If comparison bound looser, the
        // tree would be `1 == (1 or 2) < 1` and the value could still come out truthy by accident.
        expect(parseExpression('1 == 1 or 2 < 1')).toEqual({
            type: 'Binary',
            operator: 'or',
            left: { type: 'Binary', operator: '==', left: { type: 'Literal', value: 1 }, right: { type: 'Literal', value: 1 } },
            right: { type: 'Binary', operator: '<', left: { type: 'Literal', value: 2 }, right: { type: 'Literal', value: 1 } },
        });

        // And the real expression the regression was found in.
        expect(evaluate('max_apps == null or app_count < max_apps', { max_apps: null, app_count: 3 })).toBe(true);
        expect(evaluate('max_apps == null or app_count < max_apps', { max_apps: 5, app_count: 3 })).toBe(true);
        expect(evaluate('max_apps == null or app_count < max_apps', { max_apps: 3, app_count: 3 })).toBe(false);
    });

    it('binds `not` LOOSER than comparison — `not flag == true` groups as `not (flag == true)`', () => {
        expect(parseExpression('not flag == true')).toEqual({
            type: 'Unary',
            operator: 'not',
            operand: {
                type: 'Binary',
                operator: '==',
                left: { type: 'Identifier', name: 'flag' },
                right: { type: 'Literal', value: true },
            },
        });

        // The grouping is observable, not merely structural: under the WRONG grouping
        // `(not flag) == true`, flag=false gives `true == true` → true. Under the right one,
        // `not (false == true)` → also true. flag=true separates them: right grouping → false.
        expect(evaluate('not flag == true', { flag: true })).toBe(false);
        expect(evaluate('not flag == true', { flag: false })).toBe(true);
    });

    it('rejects chained comparison `a < b < c` with a message naming the fix', () => {
        expect(() => parseExpression('a < b < c')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/[Cc]hained comparison/)]) }));
        // The diagnostic must name the fix, not just refuse — research R1's secondary finding was
        // that the incidental "unexpected token" error tells the author nothing.
        expect(() => parseExpression('a < b < c')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/non-associative/)]) }));
        expect(() => parseExpression('a < b < c')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/and/)]) }));

        // Every comparison operator, not just `<`.
        expect(() => parseExpression('1 == 2 == 3')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/[Cc]hained comparison/)]) }));
        expect(() => parseExpression('a >= b <= c')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/[Cc]hained comparison/)]) }));

        // The explicit parenthesised form the message recommends must parse.
        expect(() => parseExpression('(a < b) and (b < c)')).not.toThrow();
    });
});
