// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Fail-closed short-circuit — the presence-guard idiom works at rule sites (spec 20260723 US2 / T017,
 * contract expression-validation.md §3).
 *
 * `and`/`or` short-circuit in `fail-closed`, so `x == null or <use x>` and `x != null and <use x>`
 * observe the author's verdict instead of throwing on the guarded-absent branch. Strictness on the
 * EVALUATED branch is untouched (FR-007): an unresolvable reference that IS reached still fails
 * closed. The five rows below are the evaluation-semantics table.
 */

import { hasKey } from '@zarel-ai/core';
import { parseExpression, createCompiler, createRecordContext } from '../src/index.js';
import type { CompilerPorts, ExecutionContext } from '../src/index.js';

const ports: CompilerPorts = {
    resolveFunction: () => undefined,
    classifyCalendarAnchor: () => { throw new Error('no calendar in this test'); },
    // No coded-magnitude values in this suite; the port is required so that is stated.
    codedMagnitude: null,
};
const failClosed = createCompiler(ports, 'fail-closed');

const ctxOf = (record: Record<string, unknown>): ExecutionContext => ({
    field: (n) => (hasKey(record, n) ? record[n] : null),
    resolve: () => null,
    collection: () => [],
});

/** Evaluate in fail-closed; return the verdict, or the sentinel string `THREW` on a fail-closed throw. */
const evalFC = (expr: string, record: Record<string, unknown>): unknown => {
    try {
        return failClosed(parseExpression(expr))(ctxOf(record));
    } catch {
        return 'THREW';
    }
};

describe('fail-closed and/or short-circuit', () => {
    it('row 1 — `x == null or <use x>` with x absent PASSES (no throw)', () => {
        expect(evalFC('amount == null or amount > 50', {})).toBe(true);
    });

    it('row 2 — `x != null and <use x>` with x absent does not pass, NO error', () => {
        expect(evalFC('amount != null and amount > 50', {})).toBe(false);
    });

    it('row 3 — `x == null or <use x>` with x present still passes', () => {
        expect(evalFC('amount == null or amount > 50', { amount: 100 })).toBe(true);
    });

    it('row 4 — `left and <error>` with left TRUE still evaluates the right (error preserved)', () => {
        // left (`zero == 0`) is true, so `and` evaluates the right, which divides by zero → fail-closed.
        expect(evalFC('zero == 0 and amount / 0 > 1', { zero: 0, amount: 100 })).toBe('THREW');
    });

    it('row 5 (FR-007) — an unresolvable reference on the EVALUATED branch still fails closed', () => {
        // guard true → right branch reached → `missing` is null used in a comparison → throws.
        expect(evalFC('flag and missing > 50', { flag: true })).toBe('THREW');
        // guard false → right branch short-circuited → the unresolvable ref is never reached.
        expect(evalFC('flag and missing > 50', { flag: false })).toBe(false);
    });
});

// A name the record does not OWN is absent, never the `Object.prototype` member it also
// names. The compiler's member reads and the aggregation row's `field` are the compiler's own.
describe('an inherited member name reads as absent', () => {
    const engine = createCompiler(ports, 'engine');
    const relCtx = (related: Record<string, unknown>): ExecutionContext => ({
        field: () => null,
        resolve: () => related,
        collection: () => [],
    });

    // The identifier grammar is `[a-z][a-z0-9_]*`, so `constructor` is the one Object.prototype
    // member an expression can name (`toString` and `__proto__` are refused at parse).
    it('fail-closed `rel.constructor` on a related record that does not own it is "not found"', () => {
        expect(() => failClosed(parseExpression('rel.constructor == 1'))(relCtx({ id: 1 })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringContaining('Field \'constructor\' not found in entity \'rel\'')]) }));
    });

    it('the presence guard over `rel.constructor` reads it as absent, and an owned one as present', () => {
        expect(failClosed(parseExpression('rel.constructor == null'))(relCtx({ id: 1 }))).toBe(true);
        expect(failClosed(parseExpression('rel.constructor == \'acme\''))(relCtx({ constructor: 'acme' }))).toBe(true);
    });

    it('engine `rel.constructor` reads null on a related record that does not own it', () => {
        expect(engine(parseExpression('rel.constructor'))(relCtx({ id: 1 }))).toBeNull();
    });

    it('an aggregation row\'s context reads null for `constructor` on a row that does not own it', () => {
        const row = createRecordContext({ amount: 1 }, relCtx({}));
        expect(row.field('constructor')).toBeNull();
        expect(createRecordContext({ constructor: 'acme' }, relCtx({})).field('constructor')).toBe('acme');
    });

    it('engine `rel.sub.constructor` (the general member path) reads null on an object that does not own it', () => {
        expect(engine(parseExpression('rel.sub.constructor'))(relCtx({ sub: { id: 1 } }))).toBeNull();
        expect(engine(parseExpression('rel.sub.constructor'))(relCtx({ sub: { constructor: 'acme' } }))).toBe('acme');
    });
});
