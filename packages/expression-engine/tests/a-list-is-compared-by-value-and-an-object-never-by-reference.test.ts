// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `==`/`!=` compare by VALUE or not at all.
 *
 * Both compiler modes fell through to `===`/`!==` (loose `==` in fail-closed) for any operand, so
 * two lists — or any two objects — compared by REFERENCE: `items != persisted.items` was `true` on
 * every update, including the ones that did not touch the list, and `items == persisted.items` was
 * never true. And publish passed both, because a `reference[]` typed `unknown`. Now:
 *
 *  - a list equals another list element by element, in order, whatever the list type;
 *  - a list compared with a value that is not a list, and an `address` or a `geolocation` compared
 *    with anything but `null`, is refused at publish, and throws if an evaluation meets it anyway;
 *  - SQL never compares a list: the push authority has no reading for one.
 *
 * The first table is the issue's own measurement, through the pair `CheckService` uses.
 */
import { createCompiler, parseExpression, type ExecutionContext } from '@zarel-ai/expression-core';
import { compileExpression, ENGINE_COMPILER_PORTS } from '../src/expression-compiler';
import { validateContractExpressions } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';
import { lowerRowPredicate } from '../src/aggregation-push';

/** The shape `buildCheckEvalContext` returns: `field` reads the payload, `resolve('persisted')` the prior row. */
function checkContext(payload: Record<string, unknown>, prior: Record<string, unknown>): ExecutionContext {
    return {
        field: (name) => payload[name] ?? null,
        resolve: (base) => (base === 'persisted' ? prior : null),
        collection: () => [],
    };
}

const evaluate = (expression: string, payload: Record<string, unknown>, prior: Record<string, unknown>): unknown =>
    compileExpression(parseExpression(expression))(checkContext(payload, prior));

describe('the issue\'s measurement, engine mode (entity checks)', () => {
    it.each([
        ['items != persisted.items', { items: [1, 2, 3] }, { items: [1, 2, 3] }, false],
        ['items == persisted.items', { items: [1, 2, 3] }, { items: [1, 2, 3] }, true],
        ['items != persisted.items', { items: [1, 2, 4] }, { items: [1, 2, 3] }, true],
        ['items != persisted.items', { items: [1, 2] }, { items: [1, 2, 3] }, true],
        // Ordered: the same members in another order are another list.
        ['items == persisted.items', { items: [3, 2, 1] }, { items: [1, 2, 3] }, false],
        ['items == persisted.items', { items: [] }, { items: [] }, true],
        // An update that does not carry the list: absent against a list is a presence answer.
        ['items != persisted.items', { status: 'x' }, { items: [1, 2, 3] }, true],
    ])('%s over %j and prior %j is %s', (expression, payload, prior, expected) => {
        expect(evaluate(expression, payload, prior)).toBe(expected);
    });

    it('throws rather than compare a list with a scalar, or two objects by reference', () => {
        expect(() => evaluate('items == persisted.items', { items: [1] }, { items: 1 })).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringContaining('a list can only be compared with another list')]) }));
        expect(() => evaluate('where == persisted.where', { where: { lat: 1, lng: 2 } }, { where: { lat: 1, lng: 2 } }))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringContaining('an object has no defined equality')]) }));
    });

    it('a row a composite write creates inline is a new record: unequal to any stored id, and not refused', () => {
        // The check view holds the projected child row where its id will be.
        expect(evaluate('items != persisted.items', { items: [1, { name: 'new' }] }, { items: [1, 2] })).toBe(true);
        expect(evaluate('items == persisted.items', { items: [1, { name: 'new' }] }, { items: [1, 2] })).toBe(false);
        expect(evaluate('account != persisted.account', { account: { name: 'new' } }, { account: 7 })).toBe(true);
    });
});

describe('fail-closed mode (rule sites) compares lists by value too', () => {
    const failClosed = createCompiler(ENGINE_COMPILER_PORTS, 'fail-closed');
    const evaluateRule = (expression: string, payload: Record<string, unknown>): unknown =>
        failClosed(parseExpression(expression))(checkContext(payload, {}));

    it('two equal lists are equal, element by element under the mode\'s loose scalar equality', () => {
        expect(evaluateRule('a == b', { a: [1, 2], b: [1, 2] })).toBe(true);
        expect(evaluateRule('a != b', { a: [1, 2], b: [1, 2] })).toBe(false);
        expect(evaluateRule('a == b', { a: ['1', 2], b: [1, 2] })).toBe(true);
        expect(evaluateRule('a == b', { a: [1, 2], b: [2, 1] })).toBe(false);
    });

    it('and still refuses a list against a scalar', () => {
        expect(() => evaluateRule('a == b', { a: [1], b: 1 })).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringContaining('a list can only be compared with another list')]) }));
    });
});

describe('at publish', () => {
    const accounts: ValidatableEntity = { name: 'accounts', fields: [{ name: 'name', type: 'string' }] };
    const orders: ValidatableEntity = {
        name: 'orders',
        fields: [
            { name: 'items', type: 'reference[]', references: 'accounts' },
            { name: 'watchers', type: 'reference[]', references: 'accounts' },
            { name: 'account', type: 'reference', references: 'accounts' },
            { name: 'ship_to', type: 'address' },
            { name: 'spot', type: 'geolocation' },
            { name: 'tags', type: 'enum[]' },
            { name: 'total', type: 'number' },
            { name: 'note', type: 'string' },
        ],
    };
    const all = [accounts, orders];
    const judge = (expression: string): string[] => validateContractExpressions({
        entities: [accounts, { ...orders, checks: [{ name: 'c', on: ['update'], expression }] }],
    }, all, {}).errors;

    it.each([
        'items != persisted.items',
        'items == persisted.items',
        'items == watchers',
        'items == null',
        'items != null',
        'ship_to == null',
        'spot != null',
        // A single reference is an id, compared as one.
        'account == persisted.account',
    ])('publishes %s', (expression) => {
        expect(judge(expression)).toEqual([]);
    });

    it.each([
        ['items == total', /illegal comparison: reference-list == number — a list equals only another list/],
        ['note != items', /illegal comparison: string != reference-list — a list equals only another list/],
        ['items == tags', /illegal comparison: reference-list == string-set/],
        ['ship_to == persisted.ship_to', /illegal comparison: structured == structured — an `address` or a `geolocation` has no defined equality/],
        ['spot != 5', /illegal comparison: structured != number/],
        ['not items', /cannot apply `not` to a reference-list/],
    ])('refuses %s', (expression, message) => {
        const errors = judge(expression);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(message);
    });

    it('SQL never compares a list: the row-predicate push refuses one', () => {
        expect(lowerRowPredicate(parseExpression('items == watchers'), orders, all).kind).toBe('refused');
        expect(lowerRowPredicate(parseExpression('total == 5'), orders, all).kind).toBe('lowered');
    });
});
