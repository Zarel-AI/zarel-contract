// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `nestsDeeperThan` is the one walk both depth screens ask: the JSON request body screen and
 * `ContractParser.parse`. Its counting convention, and how a refusal names keys, are held here, once.
 */

import { MAX_JSON_DEPTH, deepBodyRefusal, describeDeepKeys, keysNestedDeeperThan, nestsDeeperThan } from '../src/json-depth';

/** `{a: {a: … 1 …}}`, `levels` objects deep. */
const deepObject = (levels: number): unknown => {
    let value: unknown = 1;
    for (let i = 0; i < levels; i++) value = { a: value };
    return value;
};

describe('nestsDeeperThan', () => {
    it('counts a scalar as 0 levels, `{}` and `[]` as 1, and `{"a": []}` as 2', () => {
        expect(nestsDeeperThan('x', 0)).toBe(false);
        expect(nestsDeeperThan(null, 0)).toBe(false);
        expect(nestsDeeperThan({}, 0)).toBe(true);
        expect(nestsDeeperThan({}, 1)).toBe(false);
        expect(nestsDeeperThan([], 1)).toBe(false);
        expect(nestsDeeperThan({ a: [] }, 1)).toBe(true);
        expect(nestsDeeperThan({ a: [] }, 2)).toBe(false);
    });

    it('answers at the bound and one level past it', () => {
        expect(nestsDeeperThan(deepObject(MAX_JSON_DEPTH), MAX_JSON_DEPTH)).toBe(false);
        expect(nestsDeeperThan(deepObject(MAX_JSON_DEPTH + 1), MAX_JSON_DEPTH)).toBe(true);
    });

    it('finds the deep branch after a shallow sibling', () => {
        expect(nestsDeeperThan({ shallow: [1, 2], deep: deepObject(MAX_JSON_DEPTH + 1) }, MAX_JSON_DEPTH + 1)).toBe(true);
    });

    it('walks 100 000 levels without overflowing the stack', () => {
        expect(nestsDeeperThan(deepObject(100_000), MAX_JSON_DEPTH)).toBe(true);
    });

    it('answers a value that contains itself rather than walking it forever', () => {
        const loop: unknown[] = [];
        loop.push(loop);
        expect(nestsDeeperThan(loop, MAX_JSON_DEPTH)).toBe(true);
    });

    it('walks into a Map, keys and values, and into a Set', () => {
        expect(nestsDeeperThan(new Map([['k', deepObject(MAX_JSON_DEPTH)]]), MAX_JSON_DEPTH)).toBe(true);
        expect(nestsDeeperThan(new Map([[deepObject(MAX_JSON_DEPTH), 'v']]), MAX_JSON_DEPTH)).toBe(true);
        expect(nestsDeeperThan(new Set([deepObject(MAX_JSON_DEPTH)]), MAX_JSON_DEPTH)).toBe(true);
        expect(nestsDeeperThan(new Set([deepObject(MAX_JSON_DEPTH - 1)]), MAX_JSON_DEPTH)).toBe(false);
    });

    it('refuses a limit that is not a non-negative integer, rather than answering it wrong', () => {
        for (const limit of [-1, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) {
            expect(() => nestsDeeperThan({}, limit)).toThrow(RangeError);
        }
    });

    it('walks a value reaching one object by exponentially many paths once per object, and still answers its depth', () => {
        // Each level names the previous one twice: 2^60 paths to the bottom, 61 levels deep.
        let shared: unknown[] = [];
        for (let i = 0; i < 60; i++) shared = [shared, shared];
        const started = Date.now();
        expect(nestsDeeperThan(shared, 61)).toBe(false);
        expect(nestsDeeperThan(shared, 60)).toBe(true);
        expect(Date.now() - started).toBeLessThan(1000);
    });

    it('re-walks a shared object reached again with fewer levels to spare', () => {
        const shared = deepObject(5);
        // First reached at level 2 (fits under 7), then at level 4, where it nests to level 8.
        expect(nestsDeeperThan([shared, [[shared]]], 7)).toBe(true);
        expect(nestsDeeperThan([shared, [[shared]]], 8)).toBe(false);
    });
});

describe('keysNestedDeeperThan and describeDeepKeys', () => {
    it('finds the deep keys of a record, and the deep indices of an array', () => {
        expect(keysNestedDeeperThan({ ok: deepObject(2), deep: deepObject(3) }, 2)).toEqual(['deep']);
        expect(keysNestedDeeperThan([deepObject(1), deepObject(3)], 2)).toEqual(['1']);
    });

    it('names at most five keys, each cut to 64 characters, says how many more, and agrees in number', () => {
        expect(describeDeepKeys(['a'])).toBe('`a` nests');
        expect(describeDeepKeys(['a', 'b'])).toBe('`a`, `b` nest');
        expect(describeDeepKeys(['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe('`a`, `b`, `c`, `d`, `e` and 2 more nest');
        expect(describeDeepKeys(['x'.repeat(70)])).toBe(`\`${'x'.repeat(64)}…\` nests`);
    });
});

describe('deepBodyRefusal', () => {
    it('passes no body, a scalar body, and a body whose every property fits the bound', () => {
        expect(deepBodyRefusal(undefined)).toBeNull();
        expect(deepBodyRefusal('text')).toBeNull();
        expect(deepBodyRefusal({ a: deepObject(MAX_JSON_DEPTH) })).toBeNull();
    });

    it('refuses a body with a property past the bound, naming the property and the bound', () => {
        expect(deepBodyRefusal({ ok: 1, payload: deepObject(MAX_JSON_DEPTH + 1) }))
            .toMatch(/^`payload` nests deeper than 32 levels, the most a request body accepts under one property\./);
    });

    it('walks a body far past any recursive walker\'s limit without overflowing', () => {
        expect(deepBodyRefusal({ payload: deepObject(20_000) })).toMatch(/^`payload` nests/);
    });
});
