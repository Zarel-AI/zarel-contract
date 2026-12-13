// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The `constraints` composition depth ceiling is ONE number, honoured at BOTH ends.
 *
 * ## The two defects this pins
 *
 * (1) **Publish accepted what the evaluator refuses.** `nestedConstraints` recurses through
 * `z.lazy` with no bound, while the evaluator stops at `MAX_COMPOSITION_DEPTH`. A contract nesting
 * deeper published clean and then refused every write to that field, reporting a `composition`
 * violation the author had no way to anticipate from the schema that accepted it.
 *
 * (2) **The ceiling was invertible.** The evaluator pushed its depth violation into the same list
 * composition operators read to decide whether a sub-schema MATCHED, so `not` inverted it: six
 * nested `not`s produced NO error at all and the field accepted every value. The guard meant to
 * bound the recursion was the reason the field stopped being checked. Structural violations — "the
 * evaluator could not evaluate this" — are now carried separately and are never inverted.
 * `record-validation`'s constraint-matrix golden records the evaluator side; this file pins the
 * declaration side and the non-invertibility invariant that makes one ceiling enough.
 */

import { FieldSchema } from '../src/parser';
import { MAX_COMPOSITION_DEPTH, validateFieldConstraints, type FieldValidationError } from '../src/field-types';

/** `not` nested `depth` levels deep, innermost carrying a real predicate. */
function nestedNot(depth: number): Record<string, unknown> {
    let node: Record<string, unknown> = { pattern: '^a' };
    for (let i = 0; i < depth; i++) node = { not: node };
    return node;
}

/** `all_of` nested `depth` levels deep — the other recursion shape. */
function nestedAllOf(depth: number): Record<string, unknown> {
    let node: Record<string, unknown> = { min_length: 2 };
    for (let i = 0; i < depth; i++) node = { all_of: [node] };
    return node;
}

const field = (constraints: Record<string, unknown>): { name: string; type: string; constraints: Record<string, unknown> } => ({ name: 'the_field', type: 'string', constraints });

describe('composition depth — one ceiling, both ends', () => {
    it('the ceiling is a shared constant, not a number typed at each end', () => {
        // Non-vacuity: a ceiling of 0 would make every "accepts" case below vacuous.
        expect(MAX_COMPOSITION_DEPTH).toBeGreaterThan(1);
    });

    describe('publish', () => {
        it.each([1, 2, MAX_COMPOSITION_DEPTH])('accepts %i level(s) of `not` nesting', (depth) => {
            expect(FieldSchema.safeParse(field(nestedNot(depth))).success).toBe(true);
        });

        it('rejects nesting past the ceiling, naming the depth', () => {
            const result = FieldSchema.safeParse(field(nestedNot(MAX_COMPOSITION_DEPTH + 1)));
            expect(result.success).toBe(false);
            const messages = result.success ? [] : result.error.issues.map(i => i.message);
            expect(messages.join(' | ')).toContain(`depth of ${MAX_COMPOSITION_DEPTH}`);
        });

        it('rejects past the ceiling through `all_of` too, not just `not`', () => {
            expect(FieldSchema.safeParse(field(nestedAllOf(MAX_COMPOSITION_DEPTH + 1))).success).toBe(false);
        });

        it('rejects a deep branch even when a sibling branch is shallow', () => {
            // The walk must visit every branch, not just the first.
            const constraints = { any_of: [{ pattern: '^a' }, nestedNot(MAX_COMPOSITION_DEPTH + 1)] };
            expect(FieldSchema.safeParse(field(constraints)).success).toBe(false);
        });
    });

    describe('the evaluator — a structural violation is never inverted', () => {
        const evaluate = (constraints: Record<string, unknown>): FieldValidationError[] =>
            validateFieldConstraints({ fieldType: 'string', name: 'the_field', constraints }, 'abc');

        it('reports the ceiling rather than silently passing, however many `not`s enclose it', () => {
            // THE defect: at every one of these depths the pre-fix evaluator returned [] for an
            // even number of enclosing `not`s, so the field accepted every value.
            for (const depth of [MAX_COMPOSITION_DEPTH + 1, MAX_COMPOSITION_DEPTH + 2]) {
                const errors = evaluate(nestedNot(depth));
                expect(errors.map(e => e.constraint)).toContain('composition');
            }
        });

        it('reports the ceiling through `any_of`, which counts non-matches', () => {
            const errors = evaluate({ any_of: [nestedNot(MAX_COMPOSITION_DEPTH + 1)] });
            expect(errors.map(e => e.constraint)).toContain('composition');
        });

        it('reports the ceiling through `one_of`, which counts matches', () => {
            const errors = evaluate({ one_of: [nestedNot(MAX_COMPOSITION_DEPTH + 1)] });
            expect(errors.map(e => e.constraint)).toContain('composition');
        });

        it('reports the ceiling ONCE for N too-deep branches, not N times', () => {
            // Each refused branch pushes its own structural error and every enclosing level
            // propagates it verbatim, so three too-deep branches produced three byte-identical
            // `composition` lines for ONE authoring mistake. They carry no index or path, so they
            // are duplicates rather than three findings.
            const errors = evaluate({
                any_of: [
                    nestedNot(MAX_COMPOSITION_DEPTH + 1),
                    nestedNot(MAX_COMPOSITION_DEPTH + 1),
                    nestedNot(MAX_COMPOSITION_DEPTH + 1),
                ],
            });
            expect(errors.filter(e => e.constraint === 'composition')).toHaveLength(1);
        });

        it('does NOT invent a value verdict about a sub-tree it declined to walk', () => {
            // The suppression used to stop at the immediately enclosing operator: the depth-5 `not`
            // correctly emitted nothing, leaving its violations EMPTY, and the depth-4 `not` read
            // that emptiness as "did not match" and reported `value must NOT match the sub-schema`.
            // Fail-closed, because the structural error rode alongside — but it named a
            // matching-rule violation when the truth was nesting depth.
            const errors = evaluate(nestedNot(MAX_COMPOSITION_DEPTH + 1));
            expect(errors.map(e => e.constraint)).toEqual(['composition']);
        });

        it('leaves nesting AT the ceiling evaluating normally', () => {
            // The complement: without this, "always reports composition" would pass the clauses
            // above while breaking every legitimately nested contract.
            const errors = evaluate(nestedNot(MAX_COMPOSITION_DEPTH));
            expect(errors.map(e => e.constraint)).not.toContain('composition');
        });
    });
});
