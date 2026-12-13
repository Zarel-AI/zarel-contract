// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A window limit is a typed variant of an entity check, told apart by its `limit:` key.
 *
 * It refuses and never asks, it has no guard expression, and it runs on create and update only —
 * so each of those is refused by name, with the guard defaults (`expression: 'true'`,
 * `effect: 'deny'`) applied only to a check that is a guard. The shape of `limit:` itself is held
 * here; what its keys may name over the contract is the publish's (`windowLimitErrors`).
 */
import { CheckSchema as RawCheckSchema, parseLimitAggregate } from '../src/parser/entity-schemas';

/** A check's kind is named: these tests write a bare `limit:` / `exclusive:` block, so the kind is added to what they parse. */
const kinded = (c: unknown): object => ({ kind: typeof c === 'object' && c !== null && 'limit' in c ? 'limit' : typeof c === 'object' && c !== null && 'exclusive' in c ? 'exclusive' : 'guard', ...(c as object) });
const CheckSchema = {
    parse: (c: unknown): ReturnType<typeof RawCheckSchema.parse> => RawCheckSchema.parse(kinded(c)),
    safeParse: (c: unknown): ReturnType<typeof RawCheckSchema.safeParse> => RawCheckSchema.safeParse(kinded(c)),
};


const LIMIT = { over: 'account', aggregate: 'sum(amount)', where: 'status != "rejected"', window: 'PT24H', max: 'account.daily_limit' };
const CHECK = { name: 'daily_amount', on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'update' }], limit: LIMIT, message: 'daily_amount_exceeded' };

const refusals = (input: unknown): string[] => {
    const parsed = CheckSchema.safeParse(input);
    return parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

/** What a trigger parses to: the verb itself (`{ verb: create }` is the spelling a contract writes). */
const PARSED_ON = ['create', 'update'];

describe('a window limit check', () => {
    it('parses as a deny with its limit and no expression', () => {
        expect(CheckSchema.parse(CHECK)).toEqual({ ...CHECK, on: PARSED_ON });
        expect(CheckSchema.parse({ ...CHECK, limit: { ...LIMIT, max: '5000' } })).toEqual({
            ...CHECK, on: PARSED_ON, limit: { ...LIMIT, max: '5000' },
        });
    });

    it.each([
        ['a go-ahead', { ...CHECK, approved_by: 'actor' }, /^approved_by: a window limit can only deny/],
        ['an expression', { ...CHECK, expression: 'amount > 0' }, /^expression: a window limit has no expression/],
        ['approvers', { ...CHECK, approvers: 2 }, /^approvers: a window limit can only deny/],
        ['a delete verb', { ...CHECK, on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'delete' }] }, /^on: a window limit runs on create and update/],
        ['a month written as a window', { ...CHECK, limit: { ...LIMIT, window: 'P1M' } }, /^limit\.window: window must be a fixed-length ISO-8601 duration/],
        ['an empty window', { ...CHECK, limit: { ...LIMIT, window: 'PT0S' } }, /^limit\.window: window must last longer than nothing/],
        ['a window no millisecond count holds', { ...CHECK, limit: { ...LIMIT, window: 'P99999999999D' } }, /^limit\.window: .*no more milliseconds than a safe integer counts/],
        ['an aggregate that is not count() or sum(<field>)', { ...CHECK, limit: { ...LIMIT, aggregate: 'avg(amount)' } }, /^limit\.aggregate: aggregate must be count\(\) or sum\(<field>\)/],
        ['an unknown limit key', { ...CHECK, limit: { ...LIMIT, period: 'month' } }, /^limit: /],
        ['no window and no calendar', { ...CHECK, limit: { ...LIMIT, window: undefined } }, /^limit\.calendar: a window limit declares exactly one of/],
        ['no max', { ...CHECK, limit: { ...LIMIT, max: undefined } }, /^limit\.max: /],
    ])('refuses %s', (_why, input, message) => {
        const issues = refusals(input);
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatch(message);
    });
});

describe('a guard check is unchanged by the variant', () => {
    it('still defaults its expression and its effect', () => {
        expect(CheckSchema.parse({ name: 'g', on: [{ kind: 'verb', verb: 'delete' }], message: 'm' })).toEqual({
            name: 'g', on: ['delete'], message: 'm', expression: 'true',
        });
    });

    it('still holds the go-ahead of a check to its rules', () => {
        expect(refusals({ name: 'g', on: [{ kind: 'verb', verb: 'create' }], message: 'm', approvers: 2 }))
            .toEqual(['approvers: approvers is only with `approved_by: others` — the default is `nobody`, which asks no one']);
        expect(refusals({ name: 'g', on: [{ kind: 'verb', verb: 'create' }], message: 'm', approved_by: 'others', approvers: 2 })).toEqual([]);
    });
});

describe('parseLimitAggregate', () => {
    it('reads count() and sum(<field>), and nothing else', () => {
        expect(parseLimitAggregate('count()')).toEqual({ fn: 'count' });
        expect(parseLimitAggregate('sum(amount)')).toEqual({ fn: 'sum', field: 'amount' });
        expect(parseLimitAggregate('sum()')).toBeNull();
        expect(parseLimitAggregate('count(amount)')).toBeNull();
        expect(parseLimitAggregate('sum(amount) ')).toBeNull();
    });
});

describe('a window limit over a calendar period', () => {
    const base = { name: 'weekly', on: [{ kind: 'verb', verb: 'create' }], message: 'weekly_exceeded' };
    const limit = { over: 'debtor', aggregate: 'count()', max: '1' };

    it.each(['day', 'week', 'month'])('parses `calendar: %s` and keeps it', (calendar) => {
        const parsed = CheckSchema.parse({ ...base, limit: { ...limit, calendar } });
        // `on` is the stored trigger: the authored `{ kind: verb, verb: create }` is the bare verb the domain holds.
        expect(parsed).toEqual({ ...base, on: ['create'], limit: { ...limit, calendar } });
    });

    it.each([
        ['neither window nor calendar', {}, /exactly one of `window`/],
        ['both', { window: 'P7D', calendar: 'week' }, /exactly one of `window`/],
        ['a calendar period that is no period', { calendar: 'year' }, /./],
        ['a month spelled as a window, pointing at `calendar`', { window: 'P1M' }, /calendar:/],
    ])('refuses %s', (_why, window, message) => {
        const parsed = CheckSchema.safeParse({ ...base, limit: { ...limit, ...window } });
        expect(parsed.success).toBe(false);
        expect(JSON.stringify((parsed as { error: unknown }).error)).toMatch(message);
    });
});
