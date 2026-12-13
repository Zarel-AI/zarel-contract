// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-004 — a computed field's expression must yield the type the field DECLARES.
 *
 * Before this, nothing anywhere compared the two. Measured against a shipped contract with a computed mirror over a reference
 * (spec `20260818-132747-closed-set-field-type`, research §2): retyping a computed field
 * `number`, or `boolean`, while its expression kept yielding a string, published CLEAN through
 * the bundled offline validator and through the importer — three mutants, three exit-0s. The
 * `fieldTypeToExpressionType` mapping existed the whole time and had five call sites, every one
 * of them typing an operand INSIDE an expression so the temporal algebra could judge an
 * operation; none of them compared the RESULT against the field.
 *
 * The rule is fail-closed on a DETERMINED disagreement and non-regressive everywhere else, which
 * is the same discipline the temporal pass already carries:
 *
 *  - determined on both sides and different → publish error;
 *  - either side `unknown` → nothing is claimed (mutant M1, a stay-green control).
 *
 * `enum[]` used to be such an `unknown` (decision D2 of the closed-set spec). Since then it is a
 * `string-set`, so `clients.allowed_environments` — a passthrough mirror of
 * `plan.allowed_environments` — is typed on BOTH sides and publishes because they agree, and a
 * mirror computing text is refused.
 */

import { validateExpression, validateAllComputedFields } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

/** The shape the three research mutants were measured against, reduced to the
 *  two entities the mirror spans. `clients.allowed_environments` is verbatim. */
const plans: ValidatableEntity = {
    name: 'plans',
    fields: [
        { name: 'plan_code', type: 'string' },
        { name: 'max_apps', type: 'number' },
        { name: 'allowed_environments', type: 'enum[]' },
    ],
};
const clientsWith = (mirrorType: string): ValidatableEntity => ({
    name: 'clients',
    fields: [
        { name: 'plan', type: 'reference', references: 'plans' },
        { name: 'allowed_environments', type: mirrorType, compute: { expression: 'plan.allowed_environments', strategy: 'write' } },
    ],
});

describe('a computed field must yield the type it declares', () => {
    it('M2 — declared `number`, expression yields a string: REJECTED', () => {
        const result = validateExpression('plan.plan_code', 'clients', 'plan_code', [
            plans,
            { name: 'clients', fields: [
                { name: 'plan', type: 'reference', references: 'plans' },
                { name: 'plan_code', type: 'number', compute: { expression: 'plan.plan_code', strategy: 'write' } },
            ] },
        ], {});
        expect(result.valid).toBe(false);
        expect(result.errors).toEqual([
            'Field \'plan_code\' on \'clients\': declares type \'number\' but its expression yields \'string\'',
        ]);
    });

    it('M3 — declared `boolean`, expression yields a string: REJECTED', () => {
        const result = validateExpression('plan.plan_code', 'clients', 'plan_code', [
            plans,
            { name: 'clients', fields: [
                { name: 'plan', type: 'reference', references: 'plans' },
                { name: 'plan_code', type: 'boolean', compute: { expression: 'plan.plan_code', strategy: 'write' } },
            ] },
        ], {});
        expect(result.valid).toBe(false);
        expect(result.errors[0]).toContain('declares type \'boolean\' but its expression yields \'string\'');
    });

    it('M1 — declared `geolocation` (an `unknown` on both sides): STILL VALID', () => {
        // The stay-green control. `geolocation` maps to `unknown`, so there is nothing to
        // compare and this pass must claim nothing.
        const result = validateExpression(
            'plan.allowed_environments', 'clients', 'allowed_environments',
            [plans, clientsWith('geolocation')], {},
        );
        expect(result).toEqual({ valid: true, errors: [] });
    });

    it('the shipped `enum[]` mirror keeps publishing', () => {
        const result = validateAllComputedFields([plans, clientsWith('enum[]')], {});
        expect(result).toEqual({ valid: true, errors: [] });
    });

    it('an `enum[]` computed from text is REJECTED — a set is not a string', () => {
        const result = validateExpression('plan.plan_code', 'clients', 'allowed_environments', [
            plans,
            { name: 'clients', fields: [
                { name: 'plan', type: 'reference', references: 'plans' },
                { name: 'allowed_environments', type: 'enum[]', compute: { expression: 'plan.plan_code', strategy: 'write' } },
            ] },
        ], {});
        expect(result.valid).toBe(false);
        expect(result.errors[0]).toContain('declares type \'enum[]\' but its expression yields \'string\'');
    });

    it('an aggregation result is compared too — `count()` is a number, not a boolean', () => {
        const ents: ValidatableEntity[] = [
            { name: 'clients', fields: [
                { name: 'app_count', type: 'boolean', compute: { expression: 'apps@client.count()', strategy: 'write' } },
            ] },
            { name: 'apps', fields: [{ name: 'client', type: 'reference', references: 'clients' }] },
        ];
        const result = validateAllComputedFields(ents, {});
        expect(result.valid).toBe(false);
        expect(result.errors[0]).toContain('declares type \'boolean\' but its expression yields \'number\'');
    });

    it('`markdown` and `enum` are string-backed, so a string expression satisfies both', () => {
        // The declared type is named in the AUTHOR's vocabulary, so the comparison must be made
        // on the expression type behind it — otherwise every `markdown` field would be rejected
        // for yielding a `string`.
        for (const declared of ['string', 'markdown', 'enum']) {
            const result = validateAllComputedFields([
                plans,
                { name: 'clients', fields: [
                    { name: 'plan', type: 'reference', references: 'plans' },
                    { name: 'plan_code', type: declared, compute: { expression: 'plan.plan_code', strategy: 'write' } },
                ] },
            ], {});
            expect(result).toEqual({ valid: true, errors: [] });
        }
    });

    it('a bare temporal string literal is NOT refused — the walk cannot type it', () => {
        // Promotion is sibling-gated at a binary operator, so at the top level `'2026-01-01'`
        // types as `string` however the field is declared. It is the canonical stored form of a
        // `date` constant and published cleanly before this check; refusing it would be a
        // verdict invented from what the walk could not determine.
        const result = validateAllComputedFields([
            { name: 'orders', fields: [
                { name: 'cutoff', type: 'date', compute: { expression: '\'2026-01-01\'', strategy: 'write' } },
            ] },
        ], {});
        expect(result).toEqual({ valid: true, errors: [] });
    });

    // ── AND THE EXEMPTION IS THE SHAPE, NOT THE QUOTES (from review) ──────────────────
    //
    // The clause above exempted ANY top-level string literal, and its justification holds for none
    // of them except the four temporal shapes. `promoteTemporalLiteral` never promotes a string
    // that matches no temporal regex — in any context, at any sibling — so for `'yes'` the walk
    // DOES determinately know the type is `string`.
    //
    // Measured on this branch before the narrowing: both of the cases below published CLEAN. That
    // is the exact bug class NG-004 exists to close, in its simplest possible form, reopened by
    // the exemption written to protect a different case.
    it('a bare NON-temporal string literal IS refused — the walk types it determinately', () => {
        const result = validateAllComputedFields([
            { name: 'orders', fields: [
                { name: 'flag', type: 'boolean', compute: { expression: '\'yes\'', strategy: 'write' } },
            ] },
        ], {});
        expect(result.valid).toBe(false);
        expect(result.errors.join('\n')).toMatch(/declares type 'boolean' but its expression yields 'string'/);
    });

    it('and the same for a number field — one shape of the class is not the class', () => {
        const result = validateAllComputedFields([
            { name: 'orders', fields: [
                { name: 'total', type: 'number', compute: { expression: '\'oops\'', strategy: 'write' } },
            ] },
        ], {});
        expect(result.valid).toBe(false);
        expect(result.errors.join('\n')).toMatch(/declares type 'number' but its expression yields 'string'/);
    });

    it('a temporal-shaped literal is exempt ON A TEMPORAL FIELD — all four shapes, not only date', () => {
        // The exemption's justification, stated precisely: promotion is sibling-gated, and the
        // "sibling" a computed field has is the type it DECLARES. `'2026-01-01'` on a `date` field
        // could have been written as the canonical stored form of a date constant and the walk
        // cannot tell, so it says nothing. All four shapes must survive the gate — a narrowing
        // that kept only `STRICT_DATE_RE` would refuse a `datetime`, `time` or `period` constant.
        for (const [declared, literal] of [
            ['date', '2026-01-01'], ['datetime', '2026-01-01T00:00:00Z'],
            ['time', '09:30:00'], ['period', 'P1D'],
        ] as const) {
            const result = validateAllComputedFields([
                { name: 'orders', fields: [
                    { name: 'at', type: declared, compute: { expression: `'${literal}'`, strategy: 'write' } },
                ] },
            ], {});
            expect({ declared, result }).toEqual({ declared, result: { valid: true, errors: [] } });
        }
    });

    // ── AND THE SHAPE ALONE IS NOT THE AMBIGUITY (from review, round three) ────────────
    //
    // An earlier version of this file asserted the OPPOSITE of the clause below: a `boolean` field
    // computing `'2026-01-01T00:00:00Z'` was pinned VALID, which enshrined the gap as intended
    // behaviour. It is not. No promotion in any context makes that string a boolean, so the walk's
    // `string` is determinate and the field can never hold the value — the same bug class NG-004
    // exists to close, surviving a narrowing that stopped one step short of the declared type.
    it('a temporal-shaped literal on a NON-temporal field is refused — the field is the sibling', () => {
        for (const [declared, literal] of [
            ['boolean', '2026-01-01T00:00:00Z'], ['number', '09:30:00'], ['boolean', 'P1D'],
            ['number', '2026-01-01'],
        ] as const) {
            const result = validateAllComputedFields([
                { name: 'orders', fields: [
                    { name: 'at', type: declared, compute: { expression: `'${literal}'`, strategy: 'write' } },
                ] },
            ], {});
            expect({ declared, valid: result.valid }).toEqual({ declared, valid: false });
            expect(result.errors.join('\n')).toMatch(
                new RegExp(`declares type '${declared}' but its expression yields 'string'`),
            );
        }
    });

    // ── AND THE PAIRING, WHICH IS THE LAST STEP (from review, round four) ──────────────
    //
    // Rounds one to three narrowed "every string literal" to "every temporal-shaped one" to "every
    // temporal-shaped one opposite a temporal declared type" — and the third still never checked
    // that the SHAPE and the DECLARED TYPE are the pair promotion admits. They are five types and
    // four shapes, so the exemption's whole surface is twenty cells, and the rule is one sentence:
    // a cell is exempt exactly when `promoteTemporalLiteral` opposite that declared type yields
    // that declared type. Four are green — the canonical stored form of each constant. The other
    // sixteen are the bug, and `duration`'s four are the clearest of them: it is a NUMBER-backed
    // field (`vocabulary.ts`: `backing: 'number'`), so no string of any shape can ever be in it.
    //
    // Derived, not listed: adding a fifth temporal type to the vocabulary adds its row here.
    it('the shape must be the one that promotes against THAT declared type — all 20 cells', () => {
        const SHAPES = {
            date: '2026-01-01',
            datetime: '2026-01-01T00:00:00Z',
            time: '09:30:00',
            period: 'P1D',
        } as const;
        const TEMPORAL_FIELD_TYPES = ['date', 'datetime', 'time', 'period', 'duration'] as const;

        const cells = TEMPORAL_FIELD_TYPES.flatMap(declared =>
            (Object.entries(SHAPES) as [keyof typeof SHAPES, string][]).map(([shape, literal]) => {
                const result = validateAllComputedFields([
                    { name: 'orders', fields: [
                        { name: 'at', type: declared, compute: { expression: `'${literal}'`, strategy: 'write' } },
                    ] },
                ], {});
                // A shape promotes opposite the declared type only when it IS that type — the
                // one rule, restated nowhere: `promoteTemporalLiteral` gates each shape on its
                // own sibling, and `duration` (a span) is the sibling of no literal shape at all.
                return { declared, shape, expected: shape === declared, valid: result.valid };
            }),
        );

        expect(cells.filter(c => c.expected)).toHaveLength(4);
        expect(cells.filter(c => !c.expected)).toHaveLength(16);
        expect(cells.map(({ declared, shape, valid }) => ({ declared, shape, valid })))
            .toEqual(cells.map(({ declared, shape, expected }) => ({ declared, shape, valid: expected })));
    });

    // The stay-green control for the silence above. A literal of the RIGHT shape whose VALUE is
    // not a real one promotes to `unknown`, and this clause keeps saying nothing about it: "this
    // is not a real date" is a different complaint from "this expression cannot yield the declared
    // type", nothing reports the former at the top level, and answering the latter in its place
    // would put a misleading clause on a genuine mistake. Refusing it here would also be the
    // fourth round of this function inventing a verdict it cannot determine.
    it('a calendar-INVALID literal of the right shape is still not this clause\'s complaint', () => {
        for (const [declared, literal] of [
            ['date', '2026-02-30'], ['time', '25:00:00'], ['datetime', '2026-01-01T00:00:00'],
        ] as const) {
            const result = validateAllComputedFields([
                { name: 'orders', fields: [
                    { name: 'at', type: declared, compute: { expression: `'${literal}'`, strategy: 'write' } },
                ] },
            ], {});
            expect({ declared, errors: result.errors.filter(e => /but its expression yields/.test(e)) })
                .toEqual({ declared, errors: [] });
        }
    });

    it('a reference error suppresses it — a back-ref typo yields ONE complaint, not two', () => {
        // `count()` types as `number` even when the back-reference does not resolve, so guarding
        // on the temporal errors alone reported the unresolved ref AND a type mismatch.
        const result = validateAllComputedFields([
            { name: 'clients', fields: [
                { name: 'app_count', type: 'boolean', compute: { expression: 'apps@wrongref.count()', strategy: 'write' } },
            ] },
            { name: 'apps', fields: [{ name: 'client', type: 'reference', references: 'clients' }] },
        ], {});
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain('must be a scalar \'reference\' field');
    });

    it('a mismatch is reported ONCE — a navigation error suppresses it', () => {
        // One mistake, one complaint: the reference pass already named the typo, and the
        // expression types as `unknown` behind it, so there is nothing determined to disagree.
        const result = validateExpression('plan.plan_cod', 'clients', 'plan_code', [
            plans,
            { name: 'clients', fields: [
                { name: 'plan', type: 'reference', references: 'plans' },
                { name: 'plan_code', type: 'boolean', compute: { expression: 'plan.plan_cod', strategy: 'write' } },
            ] },
        ], {});
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain('has no field \'plan_cod\'');
    });

    it('a temporal violation suppresses it too — the algebra already spoke', () => {
        const ents: ValidatableEntity[] = [
            { name: 'bookings', fields: [
                { name: 'starts_at', type: 'date' },
                { name: 'ends_at', type: 'date' },
                { name: 'span', type: 'boolean', compute: { expression: 'starts_at + ends_at', strategy: 'write' } },
            ] },
        ];
        const result = validateAllComputedFields(ents, {});
        expect(result.errors).toHaveLength(1);
        expect(result.errors[0]).toContain('date + date');
    });
});
