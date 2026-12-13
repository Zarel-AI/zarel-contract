// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A window limit is judged at publish as the runtime will read it: one SQL aggregate over
 * the rows of its own entity that point at the same `over` record, compared with a number.
 *
 * Each refusal below is a limit that would otherwise publish and then refuse every write it runs
 * on, because the runtime could not lock its key, aggregate its window in SQL, or compare its
 * bound. The two worked examples of the contract reference — a daily amount and a daily count on
 * a transfer — publish clean, and are the control every refusal is measured against.
 */

import { judgeContractExpressions } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const accounts: ValidatableEntity = {
    name: 'accounts',
    fields: [
        { name: 'daily_limit', type: 'number' },
        { name: 'daily_count', type: 'number' },
        { name: 'holder', type: 'string' },
    ],
};
const transfers: ValidatableEntity = {
    name: 'transfers',
    fields: [
        { name: 'account', type: 'reference', references: 'accounts' },
        { name: 'sealed_account', type: 'reference', references: 'accounts', personal: true },
        { name: 'derived_account', type: 'reference', references: 'accounts', compute: { expression: 'account', strategy: 'read' } },
        { name: 'watchers', type: 'reference[]', references: 'accounts' },
        { name: 'amount', type: 'number' },
        { name: 'price', type: 'currency' },
        { name: 'memo', type: 'string' },
        { name: 'status', type: 'enum' },
        { name: 'shown', type: 'number', compute: { expression: 'amount * 2', strategy: 'read' } },
    ],
};
const allEntities = [accounts, transfers];

interface Limit { over: string; aggregate: string; where?: string; window: string; max: string }

const DAILY_AMOUNT: Limit = { over: 'account', aggregate: 'sum(amount)', where: 'status != "rejected"', window: 'PT24H', max: 'account.daily_limit' };
const DAILY_COUNT: Limit = { over: 'account', aggregate: 'count()', window: 'P1D', max: '10' };

function judge(limit: Limit): readonly string[] {
    return judgeContractExpressions({
        entities: [accounts, { ...transfers, checks: [{ name: 'cap', on: ['create', 'update'], limit }] }],
    }, allEntities, {}).errors;
}

describe('a window limit at publish', () => {
    it('the daily amount and the daily count limits of the worked example publish clean', () => {
        expect(judge(DAILY_AMOUNT)).toEqual([]);
        expect(judge(DAILY_COUNT)).toEqual([]);
        expect(judge({ ...DAILY_COUNT, max: 'account.daily_count' })).toEqual([]);
    });

    it.each([
        ['over names no field', { ...DAILY_AMOUNT, over: 'wallet' }, /over names 'wallet', which is not a field of 'transfers'/],
        ['over is not a reference', { ...DAILY_AMOUNT, over: 'memo' }, /a 'string' field: it must be a single 'reference' field/],
        ['over is personal', { ...DAILY_AMOUNT, over: 'sealed_account' }, /over names 'sealed_account', which is personal — sealed outside the record's data: no stored row can be keyed on it/],
        ['over is computed when read', { ...DAILY_AMOUNT, over: 'derived_account' }, /over names 'derived_account', which is computed when a record is read — never stored/],
        ['over is a reference[]', { ...DAILY_AMOUNT, over: 'watchers' }, /a 'reference\[\]' field: it must be a single 'reference' field/],
        ['the sum names no field', { ...DAILY_AMOUNT, aggregate: 'sum(fee)' }, /sums 'fee', which is not a field of 'transfers'/],
        ['the sum is over a coded amount', { ...DAILY_AMOUNT, aggregate: 'sum(price)', max: '100' }, /aggregate 'sum\(price\)' yields 'currency': a limit bounds a number/],
        ['the sum is over a field computed when read', { ...DAILY_AMOUNT, aggregate: 'sum(shown)' }, /its window cannot be evaluated/],
        ['the sum is over a string', { ...DAILY_AMOUNT, aggregate: 'sum(memo)' }, /aggregate 'sum\(memo\)': illegal aggregation: sum of string/],
        ['where navigates', { ...DAILY_AMOUNT, where: 'account.holder == "x"' }, /its window cannot be evaluated/],
        ['where reads the clock', { ...DAILY_AMOUNT, where: 'hour(now()) > 3' }, /its window cannot be evaluated/],
        ['max is a string', { ...DAILY_AMOUNT, max: 'account.holder' }, /max 'account.holder' yields 'string'/],
        ['max cannot be typed', { ...DAILY_AMOUNT, max: 'null' }, /max 'null' yields 'unknown'/],
    ])('refuses a limit whose %s', (_why, limit, message) => {
        const errors = judge(limit);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/^Check 'transfers\.cap' limit on 'transfers': /);
        expect(errors[0]).toMatch(message);
    });

    it('a where or a max naming an unknown field is refused once, by the reference pass', () => {
        const where = judge({ ...DAILY_AMOUNT, where: 'nope == 1' });
        expect(where).toHaveLength(1);
        expect(where[0]).toMatch(/limit where on 'transfers'.*nope/);
        const max = judge({ ...DAILY_AMOUNT, max: 'account.nope' });
        expect(max).toHaveLength(1);
        expect(max[0]).toMatch(/limit max on 'transfers'.*nope/);
    });

    it('a where that does not yield a boolean is refused once, by its site', () => {
        const errors = judge({ ...DAILY_AMOUNT, where: 'amount + 1' });
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/limit where on 'transfers': a 'checks' expression must yield 'boolean'/);
    });
});
