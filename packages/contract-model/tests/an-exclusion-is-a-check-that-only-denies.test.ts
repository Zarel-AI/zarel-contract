// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An exclusion is a typed variant of an entity check, told apart by its `exclusive:` key: it
 * refuses and never asks, has no guard expression, runs on create and update, and is never also a
 * window limit. The shape of `exclusive:` is held here; what its keys may name is the publish's.
 */
import { CheckSchema as RawCheckSchema, parseExclusiveEnd } from '../src/parser/entity-schemas';

/** A check's kind is named: these tests write a bare `limit:` / `exclusive:` block, so the kind is added to what they parse. */
const kinded = (c: unknown): object => ({ kind: typeof c === 'object' && c !== null && 'limit' in c ? 'limit' : typeof c === 'object' && c !== null && 'exclusive' in c ? 'exclusive' : 'guard', ...(c as object) });
const CheckSchema = {
    parse: (c: unknown): ReturnType<typeof RawCheckSchema.parse> => RawCheckSchema.parse(kinded(c)),
    safeParse: (c: unknown): ReturnType<typeof RawCheckSchema.safeParse> => RawCheckSchema.safeParse(kinded(c)),
};


const EXCLUSIVE = { over: 'professional', from: 'starts_at', to: 'starts_at + duration', where: 'state != "cancelled"' };
const CHECK = { name: 'no_double_booking', on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'update' }], exclusive: EXCLUSIVE, message: 'slot_taken' };

const refusals = (input: unknown): string[] => {
    const parsed = CheckSchema.safeParse(input);
    return parsed.success ? [] : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

/** What a trigger parses to: the verb itself (`{ verb: create }` is the spelling a contract writes). */
const PARSED_ON = ['create', 'update'];

describe('an exclusion check', () => {
    it('parses as a deny with its exclusion and no expression', () => {
        expect(CheckSchema.parse(CHECK)).toEqual({ ...CHECK, on: PARSED_ON });
        expect(CheckSchema.parse({ ...CHECK, exclusive: { ...EXCLUSIVE, to: 'ends_at', where: undefined } }))
            .toEqual({ ...CHECK, on: PARSED_ON, exclusive: { over: 'professional', from: 'starts_at', to: 'ends_at' } });
    });

    it.each([
        ['a go-ahead', { ...CHECK, approved_by: 'actor' }, /^approved_by: an exclusion can only deny/],
        ['an expression', { ...CHECK, expression: 'x > 0' }, /^expression: an exclusion has no expression/],
        ['a delete verb', { ...CHECK, on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'delete' }] }, /^on: an exclusion runs on create and update/],
        ['a limit beside it', { ...CHECK, limit: { over: 'a', aggregate: 'count()', window: 'PT1H', max: '1' } }, /^exclusive: a `exclusive:` block belongs to a check of `kind: exclusive`/],
        ['a `to` that is an expression', { ...CHECK, exclusive: { ...EXCLUSIVE, to: 'starts_at + 1' } }, /^exclusive\.to: to must be a datetime field/],
        ['an unknown key', { ...CHECK, exclusive: { ...EXCLUSIVE, window: 'PT1H' } }, /^exclusive: /],
        ['no from', { ...CHECK, exclusive: { ...EXCLUSIVE, from: undefined } }, /^exclusive\.from: /],
    ])('refuses %s', (_why, input, message) => {
        const issues = refusals(input);
        expect(issues).toHaveLength(1);
        expect(issues[0]).toMatch(message);
    });
});

describe('parseExclusiveEnd', () => {
    it('reads a field, or a field plus a duration field, and nothing else', () => {
        expect(parseExclusiveEnd('ends_at')).toEqual({ end: 'ends_at' });
        expect(parseExclusiveEnd('starts_at + duration')).toEqual({ end: 'starts_at', duration: 'duration' });
        expect(parseExclusiveEnd('starts_at + 30')).toBeNull();
        expect(parseExclusiveEnd('a - b')).toBeNull();
    });
});
