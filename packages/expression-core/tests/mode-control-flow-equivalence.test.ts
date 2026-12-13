// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-002 — `engine` and `fail-closed` differ ONLY in resolution strictness, never in control flow
 * (spec 20260723 US2 / T016, research R6).
 *
 * The two modes are compiled over one corpus against the instrumented recorder (T003) and their
 * SEQUENCES of reference reads are compared — never their results. A result-only comparison would
 * absorb a future control-flow divergence as an ordinary verdict difference; comparing sequences is
 * what makes this non-vacuous.
 *
 * The claim, stated as a sequence property: `fail-closed` reads a PREFIX of what `engine` reads.
 *  - identical control flow ⇒ the two take the same branches, so the read orders agree;
 *  - the ONE legitimate difference is strictness — `fail-closed` may STOP EARLY when a reached
 *    reference is null-in-a-strict-position (it throws) where `engine` tolerates it and reads on.
 * A prefix captures exactly that: same reads, in the same order, up to fail-closed's early stop.
 *
 * Before the T018 short-circuit, `fail-closed` evaluates BOTH operands of `and`/`or` where `engine`
 * short-circuits, so it reads MORE than engine (not a prefix) — this gate fails. After T018 both
 * short-circuit, and the prefix property holds.
 */

import { parseExpression, createCompiler } from '../src/index.js';
import type { CompilerPorts } from '../src/index.js';
import { recordingContext } from './helpers/expression-test-context.js';

const ports: CompilerPorts = {
    resolveFunction: () => undefined,
    classifyCalendarAnchor: () => { throw new Error('no calendar in this test'); },
    // No coded-magnitude values in this suite; the port is required so that is stated.
    codedMagnitude: null,
};
const engine = createCompiler(ports, 'engine');
const failClosed = createCompiler(ports, 'fail-closed');

/** The control-flow corpus — the shapes where `and`/`or` branching actually decides what is read. */
const CORPUS: readonly string[] = [
    'amount == null or amount > 50',
    'amount != null and amount > 50',
    'a > 1 and b > 2',
    'a > 1 or b > 2',
    'a > 5 and b > 10 and c > 15',
    'a == null or b > 0',
    'flag and amount > 50',
    'flag or amount > 50',
    '(a > 1 and b > 2) or c > 3',
    'a > 1 or b > 2 or c > 3',
];

/** Records chosen to drive BOTH short-circuit branches of every guard above. */
const RECORDS: ReadonlyArray<Record<string, unknown>> = [
    {}, // all-null — absence guards fire
    { a: 10, b: 20, c: 30, amount: 100, flag: true },
    { a: 0, b: 0, c: 0, amount: 0, flag: false },
];

/** Read the sequence a mode produces for `expr` over `record`, stopping at a strict throw. */
function readsFor(compile: ReturnType<typeof createCompiler>, expr: string, record: Record<string, unknown>): string[] {
    const { ctx, reads } = recordingContext(record);
    try {
        compile(parseExpression(expr))(ctx);
    } catch {
        // a fail-closed strict stop — the reads up to here are the legitimate prefix.
    }
    return reads;
}

const isPrefix = (short: string[], long: string[]): boolean =>
    short.length <= long.length && short.every((v, i) => long[i] === v);

describe('QI-002 mode control-flow equivalence', () => {
    for (const expr of CORPUS) {
        for (let r = 0; r < RECORDS.length; r++) {
            it(`\`${expr}\` reads a prefix of engine's in both modes [record ${r}]`, () => {
                const engineReads = readsFor(engine, expr, RECORDS[r]);
                const failClosedReads = readsFor(failClosed, expr, RECORDS[r]);
                expect({ expr, record: r, prefix: isPrefix(failClosedReads, engineReads) })
                    .toEqual({ expr, record: r, prefix: true });
            });
        }
    }
});
