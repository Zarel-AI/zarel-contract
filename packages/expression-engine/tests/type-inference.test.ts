// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Temporal type-inference tests (ADR-0122, Phase C).
 * The algebra table: legal ops accepted, illegal temporal ops rejected, and
 * non-temporal / null-guarded expressions untouched (non-regression, QI-004).
 */
import { parseExpression } from '@zarel-ai/expression-core';
import type { IdentifierNode, MemberNode } from '@zarel-ai/expression-core';
import {
    analyzeTemporalExpression,
    fieldTypeToExpressionType,
    type ExpressionType,
    type TypeScope,
} from '../src/type-inference';

// Field name → declared contract type, for the test resolver.
const FIELD_TYPES: Record<string, string> = {
    start_date: 'date',
    end_date: 'date',
    grace_period: 'duration',
    min_duration: 'duration',
    slot: 'duration',
    qty: 'number',
    price: 'number',
    first_name: 'string',
    last_name: 'string',
    active: 'boolean',
};

const scope: TypeScope = {
    resolve(node: IdentifierNode | MemberNode): ExpressionType {
        if (node.type === 'Identifier') return fieldTypeToExpressionType(FIELD_TYPES[node.name] ?? 'unknown');
        return 'unknown'; // navigation not exercised in this unit (covered by validator tests)
    },
    collectionScope: () => null, // aggregation collection scope not exercised here
};

function errorsFor(expr: string): string[] {
    return analyzeTemporalExpression(parseExpression(expr), scope, 'computed').errors;
}

describe('temporal type inference (ADR-0122 Phase C)', () => {
    describe('legal algebra — accepted (no errors)', () => {
        const legal = [
            'end_date - start_date',      // date − date → duration
            'start_date + grace_period',  // date + duration → date
            'grace_period + start_date',  // duration + date → date
            'end_date - grace_period',    // date − duration → date
            'grace_period + min_duration',// duration + duration → duration
            'grace_period - min_duration',// duration − duration → duration
            'grace_period * 2',           // duration · number → duration
            '2 * grace_period',           // number · duration → duration
            'grace_period / 2',           // duration / number → duration
            'slot / min_duration',        // duration / duration → number
            '-grace_period',              // −duration → duration
            'end_date > start_date',      // date ⋛ date → bool
            'end_date == start_date',
            'slot >= min_duration',       // duration ⋛ duration → bool
            'slot != min_duration',
        ];
        it.each(legal)('accepts %s', (expr) => {
            expect(errorsFor(expr)).toEqual([]);
        });
    });

    describe('illegal temporal ops — rejected', () => {
        const illegal = [
            'start_date + end_date',      // date + date
            'start_date * 2',             // date · number
            'start_date / 2',             // date / number
            'start_date + qty',           // date + number (bare number not a duration)
            'grace_period + qty',         // duration + number
            'qty + start_date',           // number + date
            'slot * min_duration',        // duration · duration
            'start_date > grace_period',  // date ⋛ duration
            'start_date == grace_period', // date == duration (numerically-equal ≠ same type)
            'slot > end_date',            // duration ⋛ date
            '-start_date',                // negate a date
            'start_date % qty',           // modulo on a date
        ];
        it.each(illegal)('rejects %s', (expr) => {
            expect(errorsFor(expr).length).toBeGreaterThan(0);
        });
    });

    describe('non-regression — non-temporal expressions never rejected (QI-004)', () => {
        const ok = [
            'qty * price',
            'qty + price',
            '(price - qty) / price * 100',
            'first_name + " " + last_name', // string concatenation
            'qty > price',
            'active == true',
            'qty > 0 and active',
        ];
        it.each(ok)('leaves %s unflagged', (expr) => {
            expect(errorsFor(expr)).toEqual([]);
        });
    });

    describe('null-guard recipe stays valid (indeterminable operand → permissive)', () => {
        it('accepts the documented `end_date == null or end_date > start_date` guard', () => {
            expect(errorsFor('end_date == null or end_date > start_date')).toEqual([]);
        });
        it('accepts a comparison against an unknown/undeclared field', () => {
            expect(errorsFor('end_date > mystery_field')).toEqual([]);
        });
    });

    describe('review-fix non-regressions (F1 Call, F2 Aggregation, F3 concat)', () => {
        const ok = [
            'min(start_date, end_date)',              // F1: min(date,date) → date
            'end_date > max(start_date, end_date)',   // F1: date > date (max preserves date)
            'abs(end_date - start_date)',             // F1: abs(duration) → duration
            'grace_period + abs(min_duration)',       // F1: duration + duration
            'line_items.sum(amount) > 5',             // F2: aggregation → unknown, no error
            'line_items.sum(span) > min_duration',    // F2: unknown > duration, permissive
            '"Due: " + end_date',                     // F3: string + date → concat
            'end_date + " (end)"',                    // F3: date + string → concat
            'line_items.count() >= min_duration',     // F2: aggregation unknown vs duration
        ];
        it.each(ok)('does not reject %s', (expr) => {
            expect(errorsFor(expr)).toEqual([]);
        });
    });

    describe('fieldTypeToExpressionType', () => {
        it('maps declared field types to expression types', () => {
            expect(fieldTypeToExpressionType('date')).toBe('date');
            expect(fieldTypeToExpressionType('duration')).toBe('duration');
            // Money keeps its identity: collapsing it to `number` is what let a contract multiply
            // a `{ amount, currency_code }` object past publish and fail closed at every evaluation.
            expect(fieldTypeToExpressionType('currency')).toBe('currency');
            expect(fieldTypeToExpressionType('markdown')).toBe('string');
            expect(fieldTypeToExpressionType('reference')).toBe('unknown');
        });
    });

    describe('an aggregation over a currency column', () => {
        const lineScope: TypeScope = {
            resolve: (node) => (node.type === 'Identifier' ? fieldTypeToExpressionType(node.name === 'subtotal' ? 'currency' : 'string') : 'unknown'),
            collectionScope: () => lineScope,
        };
        const over = (expr: string): { type: ExpressionType; errors: string[] } => {
            const { type, errors } = analyzeTemporalExpression(parseExpression(expr), lineScope, 'computed');
            return { type, errors };
        };

        it.each(['sum', 'min', 'max'])('`%s` types as money', (fn) => {
            expect(over(`lines.${fn}(subtotal)`)).toEqual({ type: 'currency', errors: [] });
        });

        it('`avg` stays refused', () => {
            expect(over('lines.avg(subtotal)').errors).toEqual(['illegal aggregation: avg of currency (not an additive dimension)']);
        });
    });
});
