// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0153 D1 — a `personal` value is sealed outside `data`, so only the application reads it.
 *
 * Two consequences for expressions, each beside a control that passes:
 *   - SQL cannot read one, so the lowering refuses it as `sealed`: a check's predicate is then
 *     estimated over a sample instead of counted in SQL, and an aggregation is evaluated by the
 *     engine — or, for a reverse aggregation, which has no in-memory evaluator, refused at publish;
 *   - a STORED (write-strategy) computed field's result lands in `data`, so it may read a `personal`
 *     value only if it is `personal` itself — followed through read-strategy fields, which are not stored.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { decideAggregationPush, lowerRowPredicate } from '../src/aggregation-push';
import { judgeContractExpressions, type ValidatableEntity } from '../src/expression-validator';
import { buildTypeScope } from '../src/type-scope';
import { analyzeTemporalExpression } from '../src/type-inference';

const customers: ValidatableEntity = {
    name: 'customers',
    fields: [
        { name: 'email', type: 'string', personal: true },
        { name: 'income', type: 'number', personal: true },
        { name: 'tier', type: 'string' },
        { name: 'spend', type: 'number' },
        { name: 'orders', type: 'reference[]', references: 'orders' },
    ],
};
const orders: ValidatableEntity = {
    name: 'orders',
    fields: [
        { name: 'customer', type: 'reference', references: 'customers' },
        { name: 'amount', type: 'number' },
        { name: 'note', type: 'string', personal: true },
    ],
};
const all = [customers, orders];

function analyzed(owner: ValidatableEntity, expression: string, site: 'check' | 'computed'): ReturnType<typeof analyzeTemporalExpression>['ast'] {
    const { ast, errors } = analyzeTemporalExpression(parseExpression(expression), buildTypeScope(owner, all), site);
    if (errors.length > 0) throw new Error(`${expression}: ${errors.join('; ')}`);
    return ast;
}

describe('SQL cannot read a personal field (ADR-0153 D1)', () => {
    it('refuses a check predicate reading one as `sealed`, so the plan estimates it', () => {
        const lowered = lowerRowPredicate(analyzed(customers, 'income > 1000', 'check'), customers, all);
        expect(lowered.kind === 'refused' && lowered.refusal.kind).toBe('sealed');
    });

    it('CONTROL: lowers the same predicate over a plain field', () => {
        expect(lowerRowPredicate(analyzed(customers, 'spend > 1000', 'check'), customers, all).kind).toBe('lowered');
    });

    const decide = (expression: string): ReturnType<typeof decideAggregationPush> => {
        const ast = analyzed(customers, expression, 'computed');
        if (ast.type !== 'Aggregation') throw new Error(expression);
        return decideAggregationPush(ast, customers, all);
    };

    it.each([
        'orders.count(amount, note == "x")',
        'orders@customer.count(amount, note == "x")',
    ])('refuses an aggregation reading one in its filter: `%s`', (expression) => {
        const decision = decide(expression);
        expect(decision.kind === 'refused' && decision.refusal.kind).toBe('sealed');
    });

    it.each([
        'orders.count(amount, amount > 1)',
        'orders@customer.count(amount, amount > 1)',
    ])('CONTROL: pushes the same aggregation over a plain field: `%s`', (expression) => {
        expect(decide(expression).kind).toBe('push');
    });

    it('refuses at publish a reverse aggregation reading one, which no in-memory evaluator can take instead', () => {
        const withCount = (filter: string): ValidatableEntity[] => all.map((e) => (e.name === 'customers'
            ? { ...e, fields: [...e.fields, { name: 'flagged', type: 'number', compute: { expression: `orders@customer.count(amount, ${filter})`, strategy: 'read' as const } }] }
            : e));
        expect(judgeContractExpressions({ entities: [] }, withCount('note == "x"'), {}).errors.join('\n'))
            .toMatch(/'note' is a personal field of 'orders'/);
        expect(judgeContractExpressions({ entities: [] }, withCount('amount > 1'), {}).errors).toEqual([]);
    });
});

describe('a stored computed field reads no personal value unless it is personal (ADR-0153 D1)', () => {
    const judge = (field: ValidatableEntity['fields'][number], owner: 'customers' | 'orders' = 'customers'): readonly string[] => {
        const entities = all.map((e) => (e.name === owner ? { ...e, fields: [...e.fields, field] } : e));
        return judgeContractExpressions({ entities: [] }, entities, {}).errors;
    };
    const computed = (expression: string, strategy: 'write' | 'read', personal?: boolean): ValidatableEntity['fields'][number] => ({
        name: 'derived', type: 'string', compute: { expression, strategy }, ...(personal ? { personal } : {}),
    });

    it.each([
        ['a local personal field', 'customers', 'email + "!"'],
        ['a personal field through a reference', 'orders', 'customer.email'],
    ] as const)('refuses one reading %s', (_label, owner, expression) => {
        expect(judge(computed(expression, 'write'), owner)).toContainEqual(
            expect.stringMatching(/computed field 'derived' is stored \(strategy: write\) and reads the personal field 'customers\.email'/),
        );
    });

    it('refuses one reading a personal field through a read-strategy field, which passes the value on', () => {
        const entities = all.map((e) => (e.name === 'customers'
            ? { ...e, fields: [...e.fields,
                { name: 'shout', type: 'string', compute: { expression: 'email + "!"', strategy: 'read' as const } },
                { name: 'derived', type: 'string', compute: { expression: 'shout + "?"', strategy: 'write' as const } }] }
            : e));
        expect(judgeContractExpressions({ entities: [] }, entities, {}).errors).toEqual([
            expect.stringMatching(/computed field 'derived' is stored .* reads the personal field 'customers\.email'/),
        ]);
    });

    it.each([
        ['declared personal itself', computed('email + "!"', 'write', true)],
        ['computed at read', computed('email + "!"', 'read')],
        ['reading only plain fields', computed('tier + "!"', 'write')],
    ])('CONTROL: publishes one %s', (_label, field) => {
        expect(judge(field)).toEqual([]);
    });
});

describe('SQL cannot read a person\'s name, which the row holds sealed (ADR-0153 Amendment 15)', () => {
    it('refuses an aggregation over it at publish', () => {
        const orgs: ValidatableEntity = { name: 'orgs', fields: [{ name: 'alices', type: 'number', compute: { expression: 'users@org.count(org, name == "alice")', strategy: 'read' } }] };
        const users: ValidatableEntity = { name: 'users', fields: [{ name: 'name', type: 'string' }, { name: 'org', type: 'reference', references: 'orgs' }] };
        expect(judgeContractExpressions({ entities: [] }, [orgs, users], {}).errors.join('\n')).toMatch(/'name' is a personal field of 'users'/);
    });
});
