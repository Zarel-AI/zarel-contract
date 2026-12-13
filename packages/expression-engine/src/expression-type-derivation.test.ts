// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Byte-identical non-regression proof for `ExpressionType` (ADR-0124 step 1, QI-001).
 * `ExpressionType` now derives its temporal members from the field-type registry
 * (`TemporalFieldTypeName`) and composes the expression scalars + `unknown`. This test
 * freezes the prior member set and proves the mapping `fieldTypeToExpressionType` is
 * unchanged for every one of the 15 field types (a faithful runtime proxy for the type,
 * since the type's temporal part is exactly the registry's non-null-temporal names).
 *
 * ONE mapping has moved since, deliberately, and it is recorded here rather than quietly edited:
 * `currency` used to collapse to `number`. That collapse was the type system ASSERTING that a
 * `{ amount, currency_code }` object is a number, which the evaluator has never agreed with — so a
 * contract multiplying a money field published clean and failed closed on every write it gated.
 * Money now keeps its identity and has its own algebra. `enum[]` moved the same way: it
 * was `unknown`, so nothing could test membership in one, and it is now `string-set`, read by
 * `contains`. And three moved for `==`/`!=`: `reference[]` is a `reference-list`, which
 * equals another list by value, and `address` and `geolocation` are `structured`, which has no
 * defined equality — both were `unknown`, so a comparison of two of them published clean and
 * compared two references at run time. The other eleven are still frozen, and that is what this
 * file is for.
 */
import { fieldTypeToExpressionType, type ExpressionType } from './type-inference.js';

// The frozen prior ExpressionType members.
const FROZEN_EXPRESSION_TYPES: readonly ExpressionType[] = [
    'date', 'datetime', 'time', 'period', 'duration', 'currency', 'string-set', 'reference-list', 'structured', 'number', 'string', 'boolean', 'unknown',
];

// The frozen field-type → expression-type mapping (unchanged from before ADR-0124).
const FROZEN_MAPPING: ReadonlyArray<[string, ExpressionType]> = [
    ['date', 'date'],
    ['datetime', 'datetime'],
    ['time', 'time'],
    ['period', 'period'],
    ['duration', 'duration'],
    ['number', 'number'],
    ['currency', 'currency'],
    ['string', 'string'],
    ['markdown', 'string'],
    ['enum', 'string'],
    // An `enum[]` is a set of its vocabulary's strings, no longer `unknown`.
    ['enum[]', 'string-set'],
    ['boolean', 'boolean'],
    ['reference', 'unknown'],
    // Typed for `==`/`!=`, no longer `unknown`.
    ['reference[]', 'reference-list'],
    ['address', 'structured'],
    ['geolocation', 'structured'],
];

describe('ADR-0124 — ExpressionType derives byte-identically', () => {
    it.each(FROZEN_MAPPING)('fieldTypeToExpressionType(%s) === %s', (fieldType, expected) => {
        expect(fieldTypeToExpressionType(fieldType)).toBe(expected);
    });

    it('the produced expression types are exactly the frozen member set', () => {
        const produced = new Set(FROZEN_MAPPING.map(([, e]) => e));
        // every produced type is a frozen member, and unknown (only produced by the
        // default arm) is present — so the union of produced ∪ {unknown} ⊆ frozen.
        for (const p of produced) expect(FROZEN_EXPRESSION_TYPES).toContain(p);
        // the five temporal + money + four non-temporal (number/string/boolean/unknown) are all reachable
        expect(produced).toEqual(new Set(FROZEN_EXPRESSION_TYPES));
    });
});
