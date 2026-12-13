// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A reverse aggregation (`entity@backRef.fn(...)`) is refused at publish wherever the runtime has
 * nothing to resolve it with.
 *
 * Only a computed field evaluates one — as a SQL aggregate scoped by the owning record's id. A
 * check's evaluation context serves the payload's own `reference[]` collections and nothing else,
 * so `transfers@payee.count() > 5` published clean and then counted an empty collection on every
 * write: `0 > 5`, a `deny` that never fired. The supported shape is the computed field on the
 * referenced entity, read by the check through the reference.
 */

import { validateAllComputedFields, validateContractExpressions } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const payees: ValidatableEntity = {
    name: 'payees',
    fields: [
        { name: 'paid_count', type: 'number', compute: { expression: 'transfers@payee.count()', strategy: 'write' } },
        { name: 'recent', type: 'reference[]', references: 'transfers' },
    ],
};
const transfers: ValidatableEntity = {
    name: 'transfers',
    fields: [
        { name: 'payee', type: 'reference', references: 'payees' },
        { name: 'amount', type: 'number' },
    ],
};
const allEntities = [payees, transfers];

/** A contract carrying ONE check on `entity`, optionally with one detail expression. */
const withCheck = (
    entity: 'payees' | 'transfers', expression: string, details?: ReadonlyArray<{ label: string; expression: string }>,
): { entities: unknown[] } => ({
    entities: [payees, transfers].map(e => (e.name !== entity ? e : {
        ...e,
        checks: [{
            name: 'too_many', on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'update' }], expression, message: 'm',
            ...(details ? { details } : {}),
        }],
    })),
});

const errorsOf = (contract: unknown): string[] =>
    validateContractExpressions(contract as never, allEntities, {}).errors;

describe('a reverse aggregation in a check', () => {
    it('is REFUSED at publish, naming the computed-field pattern that does work', () => {
        const errors = errorsOf(withCheck('payees', 'transfers@payee.count() > 5'));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('Check \'payees.too_many\'');
        expect(errors[0]).toContain('reverse aggregation \'transfers@payee.count(...)\'');
        expect(errors[0]).toContain('computed field');
    });

    it('is refused inside a detail expression too — details are evaluated in the same context', () => {
        const errors = errorsOf(withCheck('payees', 'paid_count > 5', [{ label: 'total', expression: 'transfers@payee.sum(amount)' }]));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('detail \'total\'');
        expect(errors[0]).toContain('reverse aggregation \'transfers@payee.sum(...)\'');
    });

    it('is refused nested under any operator, not only at the root', () => {
        const errors = errorsOf(withCheck('payees', 'not (transfers@payee.count(amount > 1) == 0)'));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('reverse aggregation');
    });

    it('a FORWARD aggregation over a payload `reference[]` still publishes', () => {
        expect(errorsOf(withCheck('payees', 'recent.count() > 5'))).toEqual([]);
        expect(errorsOf(withCheck('payees', 'recent.sum(amount, amount > 1) > 5'))).toEqual([]);
    });

    it('reading the computed field through the reference — the supported pattern — publishes', () => {
        expect(errorsOf(withCheck('transfers', 'payee.paid_count > 5'))).toEqual([]);
        expect(errorsOf(withCheck('payees', 'paid_count > 5'))).toEqual([]);
    });
});

describe('a reverse aggregation in a computed field', () => {
    const computedErrors = (expression: string): string[] =>
        validateAllComputedFields([
            { ...payees, fields: [...payees.fields, { name: 'probe', type: 'number', compute: { expression, strategy: 'write' } }] },
            transfers,
        ], {}).errors;

    it('publishes as the WHOLE expression — the one shape the SQL path evaluates', () => {
        expect(computedErrors('transfers@payee.count()')).toEqual([]);
        expect(computedErrors('transfers@payee.sum(amount, amount > 1)')).toEqual([]);
    });

    it('is REFUSED composed, where the in-memory evaluator would aggregate an empty collection', () => {
        const errors = computedErrors('transfers@payee.count() + 1');
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('Field \'probe\' on \'payees\'');
        expect(errors[0]).toContain('reverse aggregation \'transfers@payee.count()\' must be the whole expression');
    });

    it('composing the computed field that holds it — the supported pattern — publishes', () => {
        expect(computedErrors('paid_count + 1')).toEqual([]);
    });
});
