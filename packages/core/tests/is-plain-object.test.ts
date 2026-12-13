// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `isPlainObject` — the kernel's answer to "is this a body?", tested where it lives.
 *
 * It moved here from two byte-identical private copies (one per API plane) when a third was about
 * to be written inside `http-runtime-core`'s server-owned-key screen. Both planes now
 * re-export it, so this is the only place its behaviour is stated — and the plane suites that
 * exercised it before did so through their own doors, asserting a route's status code rather than
 * this predicate's answer.
 *
 * It is also `hasKey`'s precondition (`T extends object`), so every seam that screens a key by name
 * narrows with this first. The two are used together and neither is interesting alone.
 */

import { isPlainObject } from '../src/has-key';

describe('isPlainObject', () => {
    it('accepts an object literal, including an empty one', () => {
        expect(isPlainObject({})).toBe(true);
        expect(isPlainObject({ granted_by: 'someone' })).toBe(true);
    });

    it('accepts a NULL-PROTOTYPE object, which a `body.hasOwnProperty(…)` call could not', () => {
        // JSON.parse can produce one via `__proto__` handling, and it is a body like any other.
        expect(isPlainObject(Object.create(null))).toBe(true);
    });

    it('rejects null — the reason `typeof x === "object"` alone is not the test', () => {
        expect(isPlainObject(null)).toBe(false);
    });

    it('rejects arrays, which ARE objects and are not bodies', () => {
        // The clause a rewrite is most likely to drop: `typeof [] === 'object'` is true, so without
        // it a JSON array body would be screened for keys and pass every check.
        expect(isPlainObject([])).toBe(false);
        expect(isPlainObject([{ granted_by: 'x' }])).toBe(false);
    });

    it('rejects every scalar and `undefined`', () => {
        for (const value of [undefined, 'body', 42, 0, true, false, Symbol('s'), 10n]) {
            expect(isPlainObject(value)).toBe(false);
        }
    });

    it('accepts a class instance — this asks about SHAPE, not about construction', () => {
        // Stated because it is the case a reader is most likely to assume goes the other way. No
        // caller here ever hands it one; the seams parse JSON.
        expect(isPlainObject(new Date())).toBe(true);
    });
});
