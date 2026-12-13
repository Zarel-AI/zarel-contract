// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What the kernel owes the rule that a member chain continues only through a value that has
 * members. A chain starts from a name at every site, the evaluator reads only such a chain, and the
 * dependencies hand a judge every segment of it, told apart from a field of an aggregation's rows.
 * expression-engine's fitness test of the same name judges the hops.
 */

import { assertExpressionScope, createCompiler, extractDependencies, parseExpression, profileFor } from '../../src/index.js';
import type { CompilerPorts, ExecutionContext, ExpressionSite } from '../../src/index.js';

const ports: CompilerPorts = {
    resolveFunction: () => undefined,
    classifyCalendarAnchor: () => { throw new Error('no calendar in this test'); },
    codedMagnitude: null,
};
const compile = createCompiler(ports);
const context = (customer: Record<string, unknown> | null): ExecutionContext => ({
    field: () => null,
    resolve: (name) => (name === 'customer' ? customer : null),
    collection: () => [],
});

describe('a member chain starts from a name', () => {
    it.each(['computed', 'checks'] as const satisfies readonly ExpressionSite[])('at \'%s\', a member of a computed value is refused', (site) => {
        expect(() => assertExpressionScope(parseExpression('(a ? b : c).d'), profileFor(site))).toThrow();
    });

    it.each(['computed', 'checks'] as const satisfies readonly ExpressionSite[])('CONTROL: at \'%s\', a chain from a name is the judge\'s to refuse or admit', (site) => {
        expect(() => assertExpressionScope(parseExpression('customer.address.city'), profileFor(site))).not.toThrow();
    });

    it('the evaluator refuses a member of a computed value', () => {
        expect(() => compile(parseExpression('(a ? customer : customer).name'))(context({ name: 'x' }))).toThrow();
    });

    it('CONTROL: the evaluator reads a member of a value on the referenced record', () => {
        const city = compile(parseExpression('customer.address.city'));
        expect(city(context({ address: { city: 'Lima' } }))).toBe('Lima');
        expect(city(context({ address: null }))).toBeNull();
        expect(city(context(null))).toBeNull();
    });
});

describe('`extractDependencies` hands a judge the whole chain', () => {
    it('drops no segment of a path', () => {
        expect(extractDependencies(parseExpression('customer.address.city'))).toEqual([{ entity: 'customer', field: 'address', beyond: ['city'] }]);
        expect(extractDependencies(parseExpression('a.b.c.d'))).toEqual([{ entity: 'a', field: 'b', beyond: ['c', 'd'] }]);
    });

    it('keeps a field of an aggregation\'s rows apart from a path through the collection', () => {
        expect(extractDependencies(parseExpression('lines.qty'))).toEqual([{ entity: 'lines', field: 'qty' }]);
        expect(extractDependencies(parseExpression('lines.max(qty)'))).toEqual([{ entity: 'lines', field: '*' }, { entity: 'lines', field: 'qty', ofRows: true }]);
    });

    it('keeps both when an expression reads the same name as a row\'s field and as a path', () => {
        for (const expression of ['lines.sum(qty) + lines.qty', 'lines.qty + lines.sum(qty)']) {
            expect(extractDependencies(parseExpression(expression))).toEqual(expect.arrayContaining([{ entity: 'lines', field: 'qty' }, { entity: 'lines', field: 'qty', ofRows: true }]));
        }
    });

    it('reads a path inside an aggregation as a path, from the owner', () => {
        expect(extractDependencies(parseExpression('lines.sum(qty, customer.address.city == 1)'))).toContainEqual({ entity: 'customer', field: 'address', beyond: ['city'] });
    });
});
