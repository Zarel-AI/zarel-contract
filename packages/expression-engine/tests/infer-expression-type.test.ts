// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-004 §3 — `inferExpressionType`: the single per-node temporal type oracle,
 * extracted from the one shared walk. Answers "is this node date/duration/number?"
 * for every node — the type the SQL-strategy layer keys off.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import type { IdentifierNode, MemberNode } from '@zarel-ai/expression-core';
import { inferExpressionType, fieldTypeToExpressionType, type TypeScope, type ExpressionType } from '../src/type-inference';

const TYPES: Record<string, string> = {
    due_date: 'date',
    start_date: 'date',
    span: 'duration',
    qty: 'number',
    label: 'string',
};
const scope: TypeScope = {
    resolve: (node: IdentifierNode | MemberNode): ExpressionType =>
        node.type === 'Identifier' ? fieldTypeToExpressionType(TYPES[node.name] ?? 'unknown') : 'unknown',
    collectionScope: () => null,
};
const typeOf = (expr: string): ExpressionType => inferExpressionType(parseExpression(expr), scope);

describe('inferExpressionType (leaf + algebra)', () => {
    it('types leaves from the scope', () => {
        expect(typeOf('due_date')).toBe('date');
        expect(typeOf('span')).toBe('duration');
        expect(typeOf('qty')).toBe('number');
        expect(typeOf('label')).toBe('string');
    });

    it('types the temporal algebra', () => {
        expect(typeOf('due_date - start_date')).toBe('duration'); // date − date → duration
        expect(typeOf('due_date + span')).toBe('date');           // date + duration → date
        expect(typeOf('span + span')).toBe('duration');
        expect(typeOf('span * qty')).toBe('duration');
        expect(typeOf('due_date > start_date')).toBe('boolean');
    });

    it('promotes a date literal opposite a date and types the result', () => {
        expect(typeOf('due_date > \'2026-01-01\'')).toBe('boolean');
        expect(typeOf('due_date - \'2026-01-01\'')).toBe('duration');
    });

    it('stays permissive (unknown) on an indeterminable operand', () => {
        expect(typeOf('unknown_field')).toBe('unknown');
    });
});
