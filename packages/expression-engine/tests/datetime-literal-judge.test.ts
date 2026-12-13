// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A datetime literal is held at publish to the judge the publish path injects — the zone rules
 * this package does not carry. Every promoted literal is judged, wherever the analysis left it: in
 * a comparison, inside a function's arguments. Without a judge, none is.
 */
import { validateExpression, type DatetimeLiteralJudge, type ValidatableEntity } from '../src/expression-validator';

const visits: ValidatableEntity = {
    name: 'visits',
    fields: [
        { name: 'starts_at', type: 'datetime' },
        { name: 'late', type: 'boolean' },
        { name: 'hour_of', type: 'number' },
    ],
};
const UNNAMED = '2026-03-18T14:30:00-05:00[America/New_York]';
const NAMED = '2026-03-18T14:30:00-04:00[America/New_York]';
/** A stand-in for the zone rules: only `UNNAMED` names no instant. */
const judge: DatetimeLiteralJudge = (text) => text !== UNNAMED;

const errorsOf = (field: string, expression: string, withJudge: boolean): string[] =>
    validateExpression(expression, 'visits', field, [visits], withJudge ? { datetimeLiteral: judge } : {}).errors;

describe('datetime literals at publish', () => {
    it.each([
        ['in a comparison', 'late', `starts_at > '${UNNAMED}'`],
        ['inside a function\'s arguments', 'hour_of', `hour('${UNNAMED}')`],
    ])('refuses one that names no instant %s, naming it', (_where, field, expression) => {
        expect(errorsOf(field, expression, true)).toEqual([
            `Field '${field}' on 'visits': datetime literal '${UNNAMED}' names no instant: its zone does not exist, or does not have that offset at that wall-clock`,
        ]);
    });

    it('admits one that names an instant — the control', () => {
        expect([errorsOf('late', `starts_at > '${NAMED}'`, true), errorsOf('hour_of', `hour('${NAMED}')`, true)]).toEqual([[], []]);
    });

    it('judges nothing without a judge', () => {
        expect(errorsOf('hour_of', `hour('${UNNAMED}')`, false)).toEqual([]);
    });
});
