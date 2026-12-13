// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A reverse aggregation the SQL push declines is refused at publish.
 *
 * `entity@backRef.fn(...)` has exactly one evaluator: the computed engine's SQL aggregate, scoped
 * by the owning record's id. Whether that aggregate can be emitted was decided at runtime only, so
 * a reverse aggregation over a coded amount, a datetime, a navigation or a string `min` published
 * clean, was declined by the SQL path, fell to the in-memory evaluator — which cannot read another
 * entity's rows — and was reported `failed` on every record. The decision now has one authority
 * (`decideAggregationPush`), and publish asks it.
 */

import { validateAllComputedFields } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const transfers: ValidatableEntity = {
    name: 'transfers',
    fields: [
        { name: 'payee', type: 'reference', references: 'payees' },
        { name: 'account', type: 'reference', references: 'accounts' },
        { name: 'amount', type: 'currency' },
        { name: 'units', type: 'number' },
        { name: 'at', type: 'datetime' },
        { name: 'starts', type: 'time' },
        { name: 'cycle', type: 'period' },
        { name: 'due', type: 'date' },
        { name: 'grace', type: 'duration' },
        { name: 'memo', type: 'string' },
        { name: 'settled', type: 'boolean' },
    ],
};
const accounts: ValidatableEntity = { name: 'accounts', fields: [{ name: 'rate', type: 'number' }] };

/** The publish errors of ONE computed field `probe` on `payees`, declared `type`. */
const errorsOf = (expression: string, type = 'number'): string[] =>
    validateAllComputedFields([
        { name: 'payees', fields: [{ name: 'probe', type, compute: { expression, strategy: 'write' } }] },
        transfers,
        accounts,
    ], {}).errors;

describe('a reverse aggregation the SQL push declines', () => {
    it.each([
        // [expression, declared type, the concrete cause the message names]
        ['transfers@payee.sum(amount * 2)', 'currency', /'amount \* 2' is a currency/],
        ['transfers@payee.sum(units, amount > amount)', 'number', /'amount' is a currency/],
        ['transfers@payee.min(at)', 'datetime', /'at' is a datetime/],
        ['transfers@payee.sum(units, at > at)', 'number', /'at' is a datetime/],
        ['transfers@payee.max(starts)', 'time', /'starts' is a time of day/],
        ['transfers@payee.sum(cycle)', 'period', /'cycle' is a calendar period/],
        ['transfers@payee.max(due + grace)', 'date', /'due \+ grace' shifts a date by a duration/],
        ['transfers@payee.min(memo)', 'string', /min of string/],
        ['transfers@payee.max(settled)', 'boolean', /max of boolean/],
        ['transfers@payee.sum(abs(units))', 'number', /function call 'abs\(\.\.\.\)'/],
        ['transfers@payee.sum()', 'number', /sum\(\) names no value to aggregate/],
        // Shapes SQL can be written for and would answer differently from the engine.
        ['transfers@payee.sum(units, memo < "m")', 'number', /'memo < "m"' orders text/],
        ['transfers@payee.sum(units, memo == 9)', 'number', /'memo == 9' applies '==' to string and number/],
        ['transfers@payee.sum(units, settled and units)', 'number', /'units' is a number where a condition is expected/],
        ['transfers@payee.sum(units, account == 3)', 'number', /'account' has no type SQL can read it by/],
    ])('`%s` is REFUSED, naming the cause', (expression, type, cause) => {
        const errors = errorsOf(expression, type);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('Field \'probe\' on \'payees\'');
        expect(errors[0]).toMatch(/reverse aggregation 'transfers@payee\.(sum|min|max)\((\.\.\.)?\)' cannot be evaluated/);
        expect(errors[0]).toMatch(cause);
    });

    it('names the fix in the same message', () => {
        const [error] = errorsOf('transfers@payee.min(memo)', 'string');
        expect(error).toContain('one SQL aggregate over the \'transfers\' rows');
        expect(error).toMatch(/aggregate a number, a duration, a date or a currency field of 'transfers'/);
    });

    // A `currency` field is summed, and its extreme taken, in SQL: the currency module supplies the SQL.
    it.each(['sum', 'min', 'max'])('publishes `transfers@payee.%s(amount)` as a currency', (fn) => {
        expect(errorsOf(`transfers@payee.${fn}(amount)`, 'currency')).toEqual([]);
        expect(errorsOf(`transfers@payee.${fn}(amount, settled)`, 'currency')).toEqual([]);
    });

    it('still refuses an average of a currency, and a currency sum declared as a number', () => {
        expect(errorsOf('transfers@payee.avg(amount)', 'currency')).toHaveLength(1);
        expect(errorsOf('transfers@payee.sum(amount)', 'number')).toHaveLength(1);
    });
});
