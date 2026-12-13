// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-001 — the byte-identity gate for ADR-0124 §D5 step 2 (re-key the temporal algebra).
 *
 * A GOLDEN CHARACTERIZATION matrix: it enumerates the ENTIRE observable temporal algebra —
 * every `ExpressionType × BinaryOperator × ExpressionType`, every `AggregationFunction × inner`,
 * every unary op × operand, and every strict-literal form × sibling × op — driving the REAL
 * public entry points (`analyzeTemporalExpression` for errors, `inferExpressionType` for the
 * result type) through a mock `TypeScope`. Each cell is encoded as `type` (or `type!` when the
 * pass emitted a publish error).
 *
 * The expected values live in the sibling `type-inference-algebra-matrix.golden.json`, captured
 * from the implementation BEFORE the step-2 re-key (regenerate only via `DUMP_GOLDEN=1`). The
 * re-keying of `type-inference.ts` onto the registry temporal dimension MUST reproduce this table
 * with ZERO golden edits — that is the zero-behavior-change proof (SC-001). A single changed cell
 * (an accept→reject, a different result type, a new/lost error) fails here, naming `l op r`.
 *
 * This is a refactor characterization test: it is GREEN before AND after the change (not
 * fail-first). A red on the pre-refactor code means the golden capture is stale, not that work
 * remains.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
    ExpressionAST,
    IdentifierNode,
    MemberNode,
    BinaryOperator,
    AggregationFunction,
} from '@zarel-ai/expression-core';
import { analyzeTemporalExpression, inferExpressionType } from './type-inference.js';
import type { ExpressionType, TypeScope } from './type-inference.js';

// The full ExpressionType domain: the five temporal names + the `enum[]` set + the
// `reference[]` list and the structured values + the
// scalar-collapse targets + unknown.
const ALL_TYPES: readonly ExpressionType[] = [
    'date', 'datetime', 'time', 'period', 'duration', 'string-set', 'reference-list', 'structured', 'number', 'string', 'boolean', 'unknown',
];
const BIN_OPS: readonly BinaryOperator[] = [
    '+', '-', '*', '/', '%', '==', '!=', '<', '<=', '>', '>=', 'and', 'or',
];
const AGG_FNS: readonly AggregationFunction[] = ['sum', 'avg', 'min', 'max', 'count'];
const UNARY_OPS = ['-', 'not'] as const;
const LIT_OPS: readonly BinaryOperator[] = ['+', '-', '==', '<'];

// Strict literal forms exercised by `promoteTemporalLiteral` (the sibling-typed promotion).
const LIT_FORMS: Record<string, ExpressionAST> = {
    'date-str': { type: 'Literal', value: '2026-01-01' },
    'datetime-str': { type: 'Literal', value: '2026-01-01T12:00:00Z' },
    'time-str': { type: 'Literal', value: '12:00:00' },
    'period-str': { type: 'Literal', value: 'P1M' },
    'number': { type: 'Literal', value: 5 },
    'plain-str': { type: 'Literal', value: 'hello' },
};

/** A TypeScope whose identifiers ARE their types (`id('date')` resolves to `'date'`), and whose
 *  collection scope is itself (so an aggregation's inner expression types identically). DI over
 *  ambient — the exact seam `buildTypeScope` fills in production. */
function mockScope(): TypeScope {
    const scope: TypeScope = {
        resolve: (node: IdentifierNode | MemberNode): ExpressionType =>
            (node.type === 'Identifier' ? (node.name as ExpressionType) : 'unknown'),
        collectionScope: (): TypeScope | null => scope,
    };
    return scope;
}

const id = (name: string): ExpressionAST => ({ type: 'Identifier', name });

/** Evaluate one AST through the real public pass; encode `type` (+ `!` when it published an error). */
function evalCell(ast: ExpressionAST): string {
    const type = inferExpressionType(ast, mockScope());
    const { errors } = analyzeTemporalExpression(ast, mockScope(), 'check');
    return errors.length > 0 ? `${type}!` : type;
}

/** Build the complete observable-algebra table (the same keyspace the golden freezes). */
function buildTable(): Record<string, string> {
    const table: Record<string, string> = {};
    for (const l of ALL_TYPES) {
        for (const op of BIN_OPS) {
            for (const r of ALL_TYPES) {
                table[`bin|${l}|${op}|${r}`] = evalCell({ type: 'Binary', operator: op, left: id(l), right: id(r) });
            }
        }
    }
    for (const fn of AGG_FNS) {
        for (const inner of ALL_TYPES) {
            table[`agg|${fn}|${inner}`] = evalCell({ type: 'Aggregation', collection: 'c', fn, expression: id(inner) });
        }
    }
    for (const op of UNARY_OPS) {
        for (const t of ALL_TYPES) {
            table[`un|${op}|${t}`] = evalCell({ type: 'Unary', operator: op, operand: id(t) });
        }
    }
    for (const [form, lit] of Object.entries(LIT_FORMS)) {
        for (const op of LIT_OPS) {
            for (const sib of ALL_TYPES) {
                table[`lit|${form}|${op}|${sib}`] = evalCell({ type: 'Binary', operator: op, left: lit, right: id(sib) });
            }
        }
    }
    return table;
}

const GOLDEN_PATH = join(__dirname, 'type-inference-algebra-matrix.golden.json');

const actual = buildTable();
if (process.env.DUMP_GOLDEN) {
    writeFileSync(GOLDEN_PATH, `${JSON.stringify(actual, null, 0)}\n`);
}
const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as Record<string, string>;

describe('temporal algebra byte-identity matrix (ADR-0124 §D5 step 2, QI-001)', () => {
    it('reproduces the frozen golden for every algebra cell (zero behavior change)', () => {
        expect(actual).toEqual(golden);
    });

    it('covers the full cartesian keyspace (no missing cells)', () => {
        const expected =
            ALL_TYPES.length * BIN_OPS.length * ALL_TYPES.length +
            AGG_FNS.length * ALL_TYPES.length +
            UNARY_OPS.length * ALL_TYPES.length +
            Object.keys(LIT_FORMS).length * LIT_OPS.length * ALL_TYPES.length;
        expect(Object.keys(actual).length).toBe(expected);
    });
});

/**
 * The Open/Closed evidence (US1): the algebra dispatches on the registry's temporal DIMENSION, not
 * on the concrete type name. The proof is that the two instant-dimension types (`date`, `datetime`)
 * obey ONE identical rule shape — so a future instant-class type added to the registry is handled
 * by the SAME `type-inference.ts` code with no edit (it only ever asks `dimensionOf`). (A literal
 * new-type injection would require adding it to the L0 registry, which is where such a type lands —
 * this test asserts the structural property that makes that addition edit-free here.)
 */
describe('the temporal algebra is dimension-structured, not name-keyed (ADR-0124 Open/Closed)', () => {
    const INSTANTS: readonly ExpressionType[] = ['date', 'datetime'];
    const bin = (l: ExpressionType, op: BinaryOperator, r: ExpressionType): string =>
        evalCell({ type: 'Binary', operator: op, left: id(l), right: id(r) });

    it.each(INSTANTS)('instant %s ± a span yields the same instant (name preserved)', (X) => {
        expect(bin(X, '+', 'duration')).toBe(X);
        expect(bin('duration', '+', X)).toBe(X);
        expect(bin(X, '-', 'duration')).toBe(X);
    });

    it.each(INSTANTS)('instant %s − itself → the span type; comparisons to itself → boolean', (X) => {
        expect(bin(X, '-', X)).toBe('duration'); // the unique span type (SPAN_TYPE)
        expect(bin(X, '<', X)).toBe('boolean');
        expect(bin(X, '==', X)).toBe('boolean');
    });

    it('a pair of DISTINCT instants is rejected uniformly (the name-equality guard)', () => {
        expect(bin('date', '-', 'datetime')).toBe('unknown!');
        expect(bin('datetime', '-', 'date')).toBe('unknown!');
        expect(bin('date', '<', 'datetime')).toBe('unknown!');
        expect(bin('datetime', '>=', 'date')).toBe('unknown!');
    });
});
