// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Date-literal support in the temporal algebra (ADR-0122 NG-006).
 *
 * Context-gated, type-directed promotion: a strict-ISO string literal is
 * recognized as `date` ONLY where its binary sibling resolves to `date`, and is
 * canonicalized to a UTC-ms epoch (reusing temporal.ts:dateToEpoch). Gates for
 * QI-001..006 + QI-009 (aggregation boundary). Runtime QI-002/003 via compile.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import type { ExpressionAST, IdentifierNode, MemberNode } from '@zarel-ai/expression-core';
import { analyzeTemporalExpression, fieldTypeToExpressionType, type ExpressionType, type TypeScope } from '../src/type-inference';
import { compileExpression, type ExecutionContext } from '../src/expression-compiler';
import { dateToEpoch } from '../src/temporal';

const FIELD_TYPES: Record<string, string> = {
    expiry_date: 'date',
    due_date: 'date',
    start_date: 'date',
    grace_period: 'duration',
    min_duration: 'duration',
    status: 'string',
    qty: 'number',
};

const scope: TypeScope = {
    resolve(node: IdentifierNode | MemberNode): ExpressionType {
        if (node.type === 'Identifier') return fieldTypeToExpressionType(FIELD_TYPES[node.name] ?? 'unknown');
        return 'unknown';
    },
    // NG-004: an aggregation's collection resolves to a child scope; here the same
    // field types (so an inner `due_date` promotes a sibling literal).
    collectionScope: () => scope,
};

const errorsFor = (expr: string): string[] => analyzeTemporalExpression(parseExpression(expr), scope, 'computed').errors;
const astFor = (expr: string): ExpressionAST => analyzeTemporalExpression(parseExpression(expr), scope, 'computed').ast;

/** Does the AST contain a promoted DateLiteral node anywhere? */
function hasDateLiteral(node: ExpressionAST): boolean {
    switch (node.type) {
    case 'DateLiteral': return true;
    case 'Binary': return hasDateLiteral(node.left) || hasDateLiteral(node.right);
    case 'Unary': return hasDateLiteral(node.operand);
    case 'Conditional': return hasDateLiteral(node.test) || hasDateLiteral(node.consequent) || hasDateLiteral(node.alternate);
    case 'Call': return node.args.some(hasDateLiteral);
    case 'Aggregation': return (!!node.expression && hasDateLiteral(node.expression)) || (!!node.filter && hasDateLiteral(node.filter));
    default: return false;
    }
}

describe('QI-001 context-gating (string field untouched; date field promoted)', () => {
    it('does not promote a literal on a string-field equality', () => {
        expect(errorsFor('status == \'2020-01-01\'')).toEqual([]);
        expect(hasDateLiteral(astFor('status == \'2020-01-01\''))).toBe(false);
    });
    it('promotes a literal compared to a date field', () => {
        expect(errorsFor('expiry_date == \'2026-01-01\'')).toEqual([]);
        expect(hasDateLiteral(astFor('expiry_date == \'2026-01-01\''))).toBe(true);
    });
});

describe('QI-002 comparison accepted', () => {
    it.each(['expiry_date > \'2026-01-01\'', 'expiry_date <= \'2026-01-01\'', '\'2026-01-01\' < expiry_date'])(
        'accepts %s', (expr) => expect(errorsFor(expr)).toEqual([]),
    );
});

describe('QI-003 subtraction → duration', () => {
    it('types date − literal and literal − date as duration', () => {
        // duration compared to a duration field must be legal (proves the result is duration)
        expect(errorsFor('(due_date - \'2026-01-01\') >= min_duration')).toEqual([]);
        expect(errorsFor('(\'2026-01-01\' - due_date) < min_duration')).toEqual([]);
    });
});

describe('QI-004 date + literal still illegal (date + date)', () => {
    it('rejects date + date-literal', () => {
        expect(errorsFor('expiry_date + \'2026-01-01\'').length).toBeGreaterThan(0);
    });
});

describe('QI-005 strict-ISO gate (non-ISO stays string → loud error)', () => {
    it.each(['expiry_date > \'01/02/2026\'', 'expiry_date > \'tomorrow\'', 'expiry_date > \'2026\''])(
        'rejects %s and does not promote', (expr) => {
            expect(errorsFor(expr).length).toBeGreaterThan(0);
            expect(hasDateLiteral(astFor(expr))).toBe(false);
        },
    );
});

describe('QI-006 calendar-invalid → targeted error', () => {
    it.each(['expiry_date > \'2026-13-01\'', 'expiry_date > \'2026-02-30\''])(
        '%s → invalid date literal message', (expr) => {
            const errs = errorsFor(expr);
            expect(errs.some(e => e.includes('invalid date literal'))).toBe(true);
        },
    );
});

describe('promotion opposite a duration operand (date ± duration → date)', () => {
    // Regression: gating only on a `date` sibling left `'iso' + duration` a silent
    // string concat → runtime corruption. The literal must promote opposite a duration.
    it.each(['\'2026-06-01\' + grace_period', 'grace_period + \'2026-06-01\'', '\'2026-06-01\' - grace_period'])(
        'promotes and accepts %s', (expr) => {
            expect(errorsFor(expr)).toEqual([]);
            expect(hasDateLiteral(astFor(expr))).toBe(true);
        },
    );
});

describe('calendar validity across the full year range', () => {
    it('accepts a valid early-year date (no Date.UTC two-digit-year quirk)', () => {
        expect(errorsFor('expiry_date == \'0099-01-01\'')).toEqual([]);
        expect(hasDateLiteral(astFor('expiry_date == \'0099-01-01\''))).toBe(true);
    });
    it('accepts a real leap day (2024-02-29)', () => {
        expect(errorsFor('expiry_date == \'2024-02-29\'')).toEqual([]);
        expect(hasDateLiteral(astFor('expiry_date == \'2024-02-29\''))).toBe(true);
    });
    it('rejects a non-leap Feb 29 (2026-02-29) as invalid', () => {
        expect(errorsFor('expiry_date == \'2026-02-29\'').some(e => e.includes('invalid date literal'))).toBe(true);
    });
});

describe('NG-004 aggregation collection scope (literal inside aggregation IS promoted)', () => {
    it('promotes a date literal in an aggregation sub-expression when the collection resolves', () => {
        // Supersedes the NG-006 boundary: NG-004 recurses into the collection scope,
        // so `due_date - '2026-01-01'` promotes the literal (date − date → duration).
        const ast = astFor('line_items.sum(due_date - \'2026-01-01\')');
        expect(hasDateLiteral(ast)).toBe(true);
    });
});

describe('runtime evaluation (QI-002 / QI-003 epoch-vs-epoch)', () => {
    const ctxWith = (fields: Record<string, unknown>): ExecutionContext => ({
        field: (n) => fields[n] ?? null,
        resolve: () => null,
        collection: () => [],
    });
    it('QI-002: date > literal compares by epoch', () => {
        const fn = compileExpression(astFor('expiry_date > \'2026-01-01\''));
        expect(fn(ctxWith({ expiry_date: dateToEpoch('2026-06-01') }))).toBe(true);
        expect(fn(ctxWith({ expiry_date: dateToEpoch('2025-12-31') }))).toBe(false);
    });
    it('QI-003: date − literal yields the ms delta', () => {
        const fn = compileExpression(astFor('due_date - \'2026-01-01\''));
        const due = dateToEpoch('2026-01-11'); // +10 days
        expect(fn(ctxWith({ due_date: due }))).toBe((due as number) - (dateToEpoch('2026-01-01') as number));
    });
});
