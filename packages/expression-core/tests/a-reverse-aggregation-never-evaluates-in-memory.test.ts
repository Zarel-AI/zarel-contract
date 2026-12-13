// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A reverse aggregation is never evaluated by the in-memory compiler.
 *
 * `<entity>@<backRef>.fn()` reads the rows of ANOTHER entity that point back at this record, and an
 * `ExecutionContext` serves no such rows: `collection()` answers the record's own `reference[]`
 * collections. Compiled as a forward aggregation it asked `collection('<entity>')`, got nothing, and
 * answered `count()` 0 — a real-looking number that kept `transfers@payee.count() > 5` from ever
 * firing. Evaluation throws instead, in both modes, so the caller's own failure path decides: a
 * check fails closed and a computed field reports `failed`.
 */

import { parseExpression, createCompiler } from '../src/index.js';
import type { CompilerPorts, ExecutionContext } from '../src/index.js';

const ports: CompilerPorts = {
    resolveFunction: () => undefined,
    classifyCalendarAnchor: () => { throw new Error('no calendar in this test'); },
    codedMagnitude: null,
};

/** A context that WOULD answer rows for any collection name — so a throw cannot be "it found none". */
const ctx: ExecutionContext = {
    field: () => null,
    resolve: () => null,
    collection: () => [{ amount: 1 }, { amount: 2 }],
};

describe.each(['engine', 'fail-closed'] as const)('a reverse aggregation in %s mode', (mode) => {
    const compile = createCompiler(ports, mode);

    it.each(['transfers@payee.count()', 'transfers@payee.sum(amount)', 'transfers@payee.count() > 5'])(
        '`%s` compiles, and throws when evaluated', (expression) => {
            const compiled = compile(parseExpression(expression));
            expect(() => compiled(ctx)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Reverse aggregation 'transfers@payee\.(count|sum)\(\)' cannot be evaluated in memory/)]) }));
        },
    );

    it('a FORWARD aggregation still reads the collection', () => {
        expect(compile(parseExpression('transfers.count()'))(ctx)).toBe(2);
    });
});
