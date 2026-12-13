// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Set membership: an `enum[]` value types as `string-set`, takes part in no operator, and
 * is read by `contains(set, value)`. Built so a contract can say "the environment an app is
 * created in is one its client's plan allows" — `contains(client.allowed_environments,
 * environment) != true` — which the language could not spell while `enum[]` was `unknown`.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { compileExpression, type ExecutionContext } from '../src/expression-compiler.js';
import { analyzeTemporalExpression, inferExpressionType, type ExpressionType } from '../src/type-inference.js';
import { buildTypeScope } from '../src/type-scope.js';
import type { ValidatableEntity } from '../src/expression-validator.js';

const PLANS: ValidatableEntity = {
    name: 'plans',
    fields: [
        { name: 'allowed_environments', type: 'enum[]' },
        { name: 'default_environment', type: 'enum' },
    ],
};
const APPS: ValidatableEntity = {
    name: 'apps',
    fields: [
        { name: 'plan', type: 'reference', references: 'plans' },
        { name: 'environment', type: 'enum' },
        { name: 'tags', type: 'enum[]' },
        { name: 'n', type: 'number' },
        { name: 'txt', type: 'string' },
    ],
};
const scope = buildTypeScope(APPS, [APPS, PLANS]);

const typeOf = (expr: string): ExpressionType => inferExpressionType(parseExpression(expr), scope);
const errorsOf = (expr: string): string[] => analyzeTemporalExpression(parseExpression(expr), scope, 'check').errors;

function evaluate(expr: string, fields: Record<string, unknown>, plan: Record<string, unknown> | null): unknown {
    const { ast, errors } = analyzeTemporalExpression(parseExpression(expr), scope, 'check');
    expect(errors).toEqual([]);
    const ctx: ExecutionContext = {
        field: (name) => fields[name] ?? null,
        resolve: (entity) => (entity === 'plan' ? plan : null),
        collection: () => [],
    };
    return compileExpression(ast)(ctx);
}

describe('an `enum[]` is a string-set', () => {
    it('types a local and a navigated `enum[]` field as `string-set`', () => {
        expect(typeOf('tags')).toBe('string-set');
        expect(typeOf('plan.allowed_environments')).toBe('string-set');
    });

    it.each([
        ['tags + txt'],
        ['txt + tags'],         // asked before string concatenation, which would answer `string`
        ['tags == tags'],       // two lists compare by reference: always false
        ['tags == environment'],
        ['tags < n'],
        ['tags and true'],
        ['-tags'],
        ['not tags'],           // a list is truthy even when empty: `not` would never be true
        ['abs(tags)'],          // the permissive scalars do not take a set either
        ['max(tags, tags)'],
    ])('refuses %s at publish', (expr) => {
        expect(errorsOf(expr).length).toBeGreaterThan(0);
    });

    it('keeps the `== null` guard publishing, as every type does opposite an indeterminable operand', () => {
        expect(errorsOf('tags == null')).toEqual([]);
        expect(typeOf('tags == null')).toBe('boolean');
    });
});

describe('contains(set, value)', () => {
    it.each([
        ['contains(plan.allowed_environments, environment)'],
        ['contains(tags, \'dev\')'],
        ['contains(plan.allowed_environments, plan.default_environment)'],
    ])('accepts %s → boolean', (expr) => {
        expect(errorsOf(expr)).toEqual([]);
        expect(typeOf(expr)).toBe('boolean');
    });

    it.each([
        ['contains(environment, tags)'],   // arguments swapped
        ['contains(tags, n)'],             // a number is not a member of a string set
        ['contains(txt, environment)'],    // a string is not a set
        ['contains(tags)'],                // arity
        ['contains(nonexistent, environment)'], // an unknown argument does not wildcard-bind
    ])('refuses %s at publish', (expr) => {
        expect(errorsOf(expr).length).toBeGreaterThan(0);
    });

    const CHECK = 'contains(plan.allowed_environments, environment)';

    it('answers whether the list holds the value', () => {
        expect(evaluate(CHECK, { environment: 'dev' }, { allowed_environments: ['dev', 'custom'] })).toBe(true);
        expect(evaluate(CHECK, { environment: 'prod' }, { allowed_environments: ['dev', 'custom'] })).toBe(false);
        expect(evaluate(CHECK, { environment: 'prod' }, { allowed_environments: [] })).toBe(false);
    });

    it('answers null — not false — when the list or the value is absent', () => {
        expect(evaluate(CHECK, { environment: 'dev' }, null)).toBeNull();
        expect(evaluate(CHECK, { environment: 'dev' }, { allowed_environments: null })).toBeNull();
        expect(evaluate(CHECK, {}, { allowed_environments: ['dev'] })).toBeNull();
    });

    it('`!= true` refuses an absent list as well as a value outside it, which a check needs', () => {
        const refuses = `${CHECK} != true`;
        expect(evaluate(refuses, { environment: 'dev' }, { allowed_environments: ['dev'] })).toBe(false);
        expect(evaluate(refuses, { environment: 'prod' }, { allowed_environments: ['dev'] })).toBe(true);
        expect(evaluate(refuses, { environment: 'dev' }, null)).toBe(true);
    });
});
