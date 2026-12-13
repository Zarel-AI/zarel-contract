// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The injected client-side checker — `checkFieldConstraints` / `deferredConstraints`.
 *
 * `ui/packages/react` may not import any `@zarel-ai/*` package (spec-036 FR-001 / ADR-0093), so a
 * dashboard form receives this predicate through a port its host satisfies. What the form needs
 * that `validateFieldConstraints` cannot give it is the answer to "is my verdict COMPLETE?" — the
 * write boundary flattens the two channels because a 422 reports one list.
 *
 * The invariant every clause here defends: **an unsettled rule is reported, never rounded down to
 * "this value is fine".** That is the whole reason the result is a union rather than a list.
 */

import {
    checkFieldConstraints,
    deferredConstraints,
    validateFieldConstraints,
    UNEVALUATED_CONSTRAINTS,
    MAX_COMPOSITION_DEPTH,
    type ConstrainedField,
} from '../src/field-types';

const field = (fieldType: string, constraints: Record<string, unknown>): ConstrainedField =>
    ({ name: 'f', fieldType, constraints });

describe('deferredConstraints — a property of the DECLARATION, not of the value', () => {
    it('defers `unique`, which no value can settle', () => {
        expect(deferredConstraints(field('string', { unique: true, min_length: 3 }))).toEqual(['unique']);
    });

    it('defers nothing when every declared rule has a predicate', () => {
        expect(deferredConstraints(field('string', { min_length: 3, pattern: '^a' }))).toEqual([]);
        expect(deferredConstraints(field('number', { exclusive_minimum: 0, multiple_of: 0.5 }))).toEqual([]);
        expect(deferredConstraints(field('reference[]', { min_items: 1, unique_items: true }))).toEqual([]);
    });

    it('defers EVERY declared rule for a field type the registry does not know', () => {
        // Fail-closed: a catalog newer than the bundle must not read as validated. Composition is
        // deferred with the rest — it recurses back into the same absent predicate, so a vacuous
        // match is not a verdict.
        expect(deferredConstraints(field('quaternion', { min_length: 3, any_of: [{ pattern: '^a' }] })))
            .toEqual(['min_length', 'any_of']);
    });

    it('defers only `unique` for a KNOWN type with no value predicate', () => {
        // `enum` admits only `unique` + composition over empty leaves (BaseConstraintsSchema) and
        // implements no `ConstraintValidatable` — so it is evaluated here exactly as the write
        // boundary evaluates it. Calling that "unsettled" made the verdict say `unevaluable` and
        // carry a hard violation in the same breath.
        expect(deferredConstraints(field('enum', { unique: true }))).toEqual(['unique']);
        expect(deferredConstraints(field('enum', { not: {} }))).toEqual([]);
    });

    it('agrees with the write boundary for a predicate-less type, and says so', () => {
        const enumNot = field('enum', { not: {} });
        const result = checkFieldConstraints(enumNot, 'anything');
        // The write boundary reports the same vacuous `not` violation for the same value; a client
        // that reported `unevaluable` here would be claiming it settled nothing while agreeing
        // with the server exactly.
        expect(validateFieldConstraints(enumNot, 'anything')).toHaveLength(1);
        expect(result.outcome).toBe('checked');
        expect(result.violations.map((v) => v.rule)).toEqual(['not']);
    });

    it('is empty for a field that declares nothing', () => {
        expect(deferredConstraints({ name: 'f', fieldType: 'string' })).toEqual([]);
    });
});

describe('checkFieldConstraints — the verdict says whether it is complete', () => {
    it('reports `checked` with the violations when every rule was settled', () => {
        const result = checkFieldConstraints(field('string', { min_length: 5 }), 'ab');
        expect(result.outcome).toBe('checked');
        expect(result.violations).toEqual([{ rule: 'min_length', expected: 5, actual: 2 }]);
    });

    it('reports `checked` with NO violations for a satisfied value', () => {
        const result = checkFieldConstraints(field('string', { min_length: 2 }), 'ab');
        expect(result).toEqual({ outcome: 'checked', violations: [] });
    });

    it('reports `unevaluable` AND the violations it did find — a mix is the common case', () => {
        // Measured across the 50 shipped contracts: 22 of the 30 fields declaring `unique` also
        // declare value rules. Dropping the violations because one rule is deferred would make the
        // form worse than it is today.
        const result = checkFieldConstraints(field('string', { unique: true, min_length: 5 }), 'ab');
        expect(result.outcome).toBe('unevaluable');
        expect(result.violations).toEqual([{ rule: 'min_length', expected: 5, actual: 2 }]);
        if (result.outcome !== 'unevaluable') throw new Error('narrowing');
        expect(result.deferred).toEqual(['unique']);
    });

    it('evaluates a rule nested inside `any_of` — the defect this spec is named for', () => {
        // `fintech_credit.customers.document_id`: CPF or CNPJ. The hand-written client compiler read
        // `rules.pattern` at the top level, found nothing, and passed.
        const documentId = field('string', {
            any_of: [
                { pattern: '^\\d{3}\\.\\d{3}\\.\\d{3}-\\d{2}$' },
                { pattern: '^\\d{2}\\.\\d{3}\\.\\d{3}/\\d{4}-\\d{2}$' },
            ],
        });
        expect(checkFieldConstraints(documentId, 'hello')).toEqual({
            outcome: 'checked',
            violations: [{ rule: 'any_of', expected: 'at least one sub-schema must match', actual: 'hello' }],
        });
        expect(checkFieldConstraints(documentId, '123.456.789-00').violations).toEqual([]);
    });

    it('names the FORMAT, not prose — a consumer cannot localize `phone (E.164)`', () => {
        expect(checkFieldConstraints(field('string', { format: 'email' }), 'nope').violations)
            .toEqual([{ rule: 'format:email', expected: 'email', actual: 'nope' }]);
        // `phone`'s operator-facing `expected` is `phone (E.164)`; the rule identity is still `phone`.
        expect(checkFieldConstraints(field('string', { format: 'phone' }), 'nope').violations)
            .toEqual([{ rule: 'format:phone', expected: 'phone (E.164)', actual: 'nope' }]);
    });

    it('leaves an UNKNOWN format unqualified rather than inventing an identity', () => {
        // Publish closed `format` to the implemented set, so reaching this means a value that
        // bypassed publish. It must still surface — as `format`, which a consumer renders with its
        // fallback message, not as silence.
        const result = checkFieldConstraints(field('string', { format: 'slug' as string }), 'x');
        expect(result.violations.map((v) => v.rule)).toEqual(['format']);
    });

    it('defers a STRUCTURAL refusal instead of reporting it as a violation', () => {
        // The evaluator declined to walk the sub-schema. That is a claim about the SCHEMA; calling
        // it a violation is what let `not` invert the ceiling.
        let nested: Record<string, unknown> = { pattern: '^a' };
        for (let i = 0; i <= MAX_COMPOSITION_DEPTH; i++) nested = { not: nested };
        const result = checkFieldConstraints(field('string', nested), 'zzz');
        expect(result.outcome).toBe('unevaluable');
        if (result.outcome !== 'unevaluable') throw new Error('narrowing');
        expect(result.deferred).toEqual(['composition']);
    });
});

describe('a conjunction carries its reasons; alternatives do not', () => {
    it('`all_of` names WHICH rule failed, structured', () => {
        // The spec's own example: the form said "must satisfy every rule" and not "the ceiling is
        // 850", which is the actionable half. The detail existed — folded into `actual` as English
        // prose, which no consumer can translate.
        const score = field('number', { all_of: [{ minimum: 300 }, { maximum: 850 }] });
        const result = checkFieldConstraints(score, 9999);
        expect(result.violations).toHaveLength(1);
        expect(result.violations[0].rule).toBe('all_of');
        expect(result.violations[0].causes).toEqual([
            { rule: 'maximum', expected: 850, actual: 9999 },
        ]);
    });

    it('`any_of` and `one_of` carry NONE — their branches are alternatives', () => {
        // Naming one branch's bound as if it were required is worse than saying nothing: a CPF is
        // not wrong for failing the CNPJ pattern.
        const documentId = field('string', { any_of: [{ pattern: '^a' }, { pattern: '^b' }] });
        expect(checkFieldConstraints(documentId, 'zzz').violations[0].causes).toBeUndefined();
        const bands = field('number', { one_of: [{ maximum: 10 }, { minimum: 100 }] });
        expect(checkFieldConstraints(bands, 50).violations[0].causes).toBeUndefined();
    });

    it('leaves the 422 an operator reads byte-identical', () => {
        // `causes` rides alongside `message`; the write boundary's output is unchanged, which is
        // what the 87-case golden asserts.
        const score = field('number', { all_of: [{ minimum: 300 }, { maximum: 850 }] });
        expect(validateFieldConstraints(score, 9999)[0].message)
            .toBe('Field \'f\' violates all_of: expected "all sub-schemas must match (failed at index 1)", got "Field \'f\' violates maximum: expected 850, got 9999"');
    });
});

describe('a time bound is a BOUND, and a malformed one is a different claim', () => {
    it('reports the bound itself, not an operator glyph a consumer would interpolate', () => {
        expect(checkFieldConstraints(field('time', { minimum: '09:00:00' }), '08:00:00').violations)
            .toEqual([{ rule: 'minimum', expected: '09:00:00', actual: '08:00:00' }]);
    });

    it('separates "the value is too early" from "the SCHEMA\'s bound is malformed"', () => {
        // Two different claims under one constraint name is the §5.13 shape: a consumer rendering
        // `minimum` said "Must be at least a valid time-of-day bound (HH:mm:ss[.fff])".
        expect(checkFieldConstraints(field('time', { minimum: '25:00:00' }), '09:00:00').violations)
            .toEqual([{ rule: 'minimum_bound', expected: 'a valid time-of-day bound (HH:mm:ss[.fff])', actual: '25:00:00' }]);
    });
});

describe('the two entry points are ONE evaluation', () => {
    // A second implementation of the predicate is the disease this whole registry exists to cure,
    // so the checker must agree with the write boundary on every value violation, in order.
    const cases: ReadonlyArray<[string, Record<string, unknown>, unknown]> = [
        ['string', { min_length: 5, max_length: 2, pattern: '^z' }, 'abc'],
        ['number', { minimum: 10, exclusive_maximum: 5, multiple_of: 3 }, 7],
        ['duration', { non_negative: true }, -1],
        ['time', { minimum: '09:00:00' }, '08:00:00'],
        ['reference[]', { min_items: 2, unique_items: true }, ['a', 'a']],
        ['currency', { minimum: 100 }, { amount: 1, currency_code: 'BRL' }],
    ];
    it.each(cases)('%s agrees with validateFieldConstraints', (fieldType, constraints, value) => {
        const flat = validateFieldConstraints(field(fieldType, constraints), value);
        const checked = checkFieldConstraints(field(fieldType, constraints), value);
        expect(checked.violations.map((v) => v.actual)).toEqual(flat.map((e) => e.actual));
        expect(checked.violations.length).toBeGreaterThan(0);
    });
});

describe('the exception list is not empty and not open-ended', () => {
    // §5.5 — a census that names nothing is indistinguishable from one that passes. The gate
    // `lint-one-field-validator` proves this list equals ADMITTED − EVALUATED; this pins that the
    // list is a real, small, named thing rather than an escape hatch.
    it('names exactly the rules no value can settle', () => {
        expect(UNEVALUATED_CONSTRAINTS).toEqual(['unique', 'unique_where']);
    });
});
