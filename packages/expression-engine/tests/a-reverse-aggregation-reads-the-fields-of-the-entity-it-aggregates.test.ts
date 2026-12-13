// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A field read inside a reverse aggregation resolves against the entity it aggregates.
 *
 * In `transfers@payee.sum(units)`, `units` is a field of `transfers`. Its dependency carried the
 * collection name as its `entity` and nothing else, so the reference pass read it as NAVIGATION
 * through a reference field of the owner called `transfers` — which the owner has no reason to
 * declare. The aggregation then published only when the owner happened to hold a `reference[]` to
 * the same entity, and was refused with `navigation target 'transfers' is not reachable via a
 * reference field` everywhere else, including the YAML reference's own filtered example.
 */

import { extractDependencies, parseExpression } from '@zarel-ai/expression-core';
import { validateExpression } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const payees: ValidatableEntity = {
    name: 'payees',
    fields: [{ name: 'total', type: 'number', compute: { expression: 'transfers@payee.sum(units)', strategy: 'write' } }],
};
const transfers: ValidatableEntity = {
    name: 'transfers',
    fields: [
        { name: 'payee', type: 'reference', references: 'payees' },
        { name: 'units', type: 'number' },
        { name: 'status', type: 'string' },
    ],
};

const errorsOf = (expression: string): string[] =>
    validateExpression(expression, 'payees', 'total', [payees, transfers], {}).errors;

describe('a reverse aggregation reading a field of the entity it aggregates', () => {
    it('marks that field\'s dependency with the back-reference', () => {
        expect(extractDependencies(parseExpression('transfers@payee.sum(units, status == "paid")'))).toEqual([
            { entity: 'transfers', field: '*', backRef: 'payee' },
            { entity: 'transfers', field: 'units', backRef: 'payee' },
            { entity: 'transfers', field: 'status', backRef: 'payee' },
        ]);
    });

    it('publishes with no reference from the owner to that entity', () => {
        expect(errorsOf('transfers@payee.sum(units)')).toEqual([]);
        expect(errorsOf('transfers@payee.sum(units, status == "paid")')).toEqual([]);
        expect(errorsOf('transfers@payee.count(units > 5)')).toEqual([]);
    });

    it('is refused when the aggregated entity has no such field, naming it', () => {
        expect(errorsOf('transfers@payee.sum(nope)')).toEqual([
            'Field \'total\' on \'payees\': target entity \'transfers\' has no field \'nope\'',
        ]);
    });

    it('a FORWARD aggregation\'s field still resolves through the owner\'s collection field', () => {
        expect(extractDependencies(parseExpression('items.sum(units)'))).toEqual([
            { entity: 'items', field: '*' },
            { entity: 'items', field: 'units', ofRows: true },
        ]);
    });
});
