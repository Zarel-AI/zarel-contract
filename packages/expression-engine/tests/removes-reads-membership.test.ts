// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `removes(before, after)` is what a default consent on a list asks, so it must say a removal
 * and nothing else, which `!=` over the two lists cannot: that is also true of an addition and of a
 * reorder.
 */

import type { ExecutionContext } from '@zarel-ai/expression-core';
import { compileExpression, judgeContractExpressions, parseExpression, type ValidatableEntity } from '../src/index';

const removes = (before: unknown, after: unknown): unknown => compileExpression(parseExpression('removes(persisted.items, items)'))({
    field: (name: string) => (name === 'items' ? after : null),
    resolve: () => ({ items: before }),
    collection: () => [],
} as unknown as ExecutionContext);

describe('removes(before, after)', () => {
    it.each([
        ['one element gone', [1, 2, 3], [1, 3], true],
        ['every element gone', [1, 2], [], true],
        ['one swapped for another', [1, 2], [1, 3], true],
        ['only a row to create where an element stood', [1], [{ name: 'new' }], true],
        ['an added element', [1, 2], [1, 2, 3], false],
        ['the same list', [1, 2], [1, 2], false],
        ['a reorder', [1, 2, 3], [3, 1, 2], false],
        ['nothing held before', [], [1], false],
        ['an element carried as a row with its id', [7], [{ id: 7, name: 'kept' }], false],
        ['a row to create beside the element kept', [7], [7, { name: 'new' }], false],
        ['no list before', null, [1], null],
        ['a list stated null, which clears it', [1], null, true],
        ['nothing held, stated null', [], null, false],
    ])('%s', (_what, before, after, expected) => {
        expect(removes(before, after)).toBe(expected);
    });
});

describe('at publish', () => {
    const entity = (expression: string, on: string): ValidatableEntity => ({
        name: 'orders',
        fields: [
            { name: 'items', type: 'reference[]', references: 'lines' },
            { name: 'tags', type: 'enum[]', options: ['a'] },
            { name: 'title', type: 'string' },
        ],
        checks: [{ name: 'held', on: [on], expression, severity: 'confirm' }],
    } as unknown as ValidatableEntity);
    const errorsOf = (expression: string, on = 'update'): readonly string[] => {
        const entities = [entity(expression, on), { name: 'lines', fields: [{ name: 'qty', type: 'number' }] }];
        return judgeContractExpressions({ entities } as never, entities, {}).errors;
    };

    it('takes two lists and yields what a check decides on', () => {
        expect(errorsOf('removes(persisted.items, items)')).toEqual([]);
    });

    it.each([
        ['a set', 'removes(tags, items)'],
        ['a string', 'removes(persisted.items, title)'],
    ])('refuses %s for a list', (_what, expression) => {
        expect(errorsOf(expression)).not.toEqual([]);
    });
});
