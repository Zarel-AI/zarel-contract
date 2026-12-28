// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A site that DECIDES on an expression refuses one that does not yield a boolean.
 *
 * An earlier change held a computed field to the type it declares. Every other site the table declares —
 * `checks`, `events.rule`, `binding.assert`, `mcp_tool.check`, `mcp_tool.input_assert`, `skill.rule` —
 * decides on its expression, and every runtime evaluator reads that decision by JavaScript
 * truthiness. So `quantity + 1` as an entity check published clean and then fired on every write
 * it governed. The expectation is a column the site table carries (`expects`), so each case below
 * is driven through `validateContractExpressions` from a contract document, the way publish
 * reaches it, and one case per site proves the column is read there rather than restated here.
 */

import type { ExpressionSite } from '@zarel-ai/expression-core';
import { EXPRESSION_SITE_TABLE } from '../src/expression-site-table';
import { validateContractExpressions } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const orders: ValidatableEntity = {
    name: 'orders',
    fields: [
        { name: 'quantity', type: 'number' },
        { name: 'sku', type: 'string' },
        { name: 'paid', type: 'boolean' },
        { name: 'placed_on', type: 'date' },
        { name: 'status', type: 'enum' },
    ],
};
const allEntities = [orders];

/** One contract per site, carrying `expression` at exactly that site. */
const AT: Record<Exclude<ExpressionSite, 'computed'>, (expression: string) => unknown> = {
    checks: (expression) => ({
        entities: [{ ...orders, checks: [{ name: 'bogus', on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'update' }], expression }] }],
    }),
    'events.rule': (expression) => ({
        entities: [orders],
        events: { rules: [{ name: 'bogus', on: 'system.event', condition: expression }] },
    }),
    'binding.assert': (expression) => ({
        entities: [{
            ...orders,
            fields: orders.fields.map(f => (f.name === 'quantity' ? { ...f, binding: { assert: expression } } : f)),
        }],
    }),
    'mcp_tool.check': (expression) => ({
        entities: [],
        mcp_servers: [{
            namespace: 'shop',
            allowed_tools: [{
                name: 'refund',
                inputs: [{ name: 'quantity', type: 'number' }],
                checks: [{ name: 'bogus', expression }],
            }],
        }],
    }),
    'mcp_tool.input_assert': (expression) => ({
        entities: [],
        mcp_servers: [{
            namespace: 'shop',
            allowed_tools: [{
                name: 'refund',
                inputs: [{ name: 'quantity', type: 'number', binding: { assert: expression } }],
            }],
        }],
    }),
    'skill.rule': (expression) => ({
        entities: [],
        capabilities: [{ type: 'rule_engine', name: 'gate', config: { rules: [{ condition: expression }] } }],
        flows: [{ steps: [{ capability: 'gate', input: { quantity: '{{ quantity }}' } }] }],
    }),
};

/**
 * The same number-yielding mistake, spelled in each site's own vocabulary. A `skill.rule` reads its
 * flow step's `input:` map and an `events.rule` a system event's payload, which declare no types, so
 * `quantity + 1` is `unknown` there and claims nothing; a numeric literal is the number each can determine.
 */
const NUMBER_AT: Record<keyof typeof AT, string> = {
    checks: 'quantity + 1',
    'events.rule': '1 + 1',
    'binding.assert': 'value + 1',
    'mcp_tool.check': 'args.quantity + 1',
    'mcp_tool.input_assert': 'value + 1',
    'skill.rule': '1 + 1',
};
const BOOLEAN_AT: Record<keyof typeof AT, string> = {
    checks: 'quantity > 1',
    'events.rule': 'quantity > 1',
    'binding.assert': 'value > 1',
    'mcp_tool.check': 'args.quantity > 1',
    'mcp_tool.input_assert': 'value > 1',
    'skill.rule': 'quantity > 1',
};

const errorsOf = (contract: unknown): string[] =>
    validateContractExpressions(contract as never, allEntities, {}).errors;

const SITES = Object.keys(AT) as Array<keyof typeof AT>;

describe('a deciding site refuses an expression that does not yield a boolean', () => {
    it('every site the table declares is one of these, or is `computed` — a new site cannot skip this suite', () => {
        expect(EXPRESSION_SITE_TABLE.map(r => r.site).filter(s => s !== 'computed').sort()).toEqual([...SITES].sort());
    });

    describe.each(SITES)('%s', (site) => {
        it('REFUSES a number, naming the site and what the expression yields', () => {
            const errors = errorsOf(AT[site](NUMBER_AT[site]));
            expect(errors).toEqual([expect.stringContaining(`a '${site}' expression must yield 'boolean', and this one yields 'number'`)]);
        });

        it('ACCEPTS a comparison', () => {
            expect(errorsOf(AT[site](BOOLEAN_AT[site]))).toEqual([]);
        });
    });

    it('the refusal names WHERE the expression is, in the author\'s words', () => {
        expect(errorsOf(AT.checks('quantity + 1'))[0]).toMatch(/^Check 'orders\.bogus' on 'orders': /);
    });

    it('REFUSES a string and a date, not only a number', () => {
        expect(errorsOf(AT.checks('sku'))[0]).toContain('yields \'string\'');
        expect(errorsOf(AT.checks('placed_on'))[0]).toContain('yields \'date\'');
        expect(errorsOf(AT.checks('\'yes\''))[0]).toContain('yields \'string\'');
    });

    it('ACCEPTS a boolean field, a negation and a boolean literal', () => {
        expect(errorsOf(AT.checks('paid'))).toEqual([]);
        expect(errorsOf(AT.checks('not paid'))).toEqual([]);
        expect(errorsOf(AT.checks('true'))).toEqual([]);
    });

    it('claims nothing about `and`/`or`, which yield an OPERAND the type pass cannot determine', () => {
        // record-service fires on truthiness precisely because `quantity > 0 and sku` yields the
        // sku; refusing it would refuse a guard the runtime documents as intended.
        expect(errorsOf(AT.checks('quantity > 0 and sku'))).toEqual([]);
    });

    it('claims nothing where the operands carry no type — a `skill.rule` input', () => {
        expect(errorsOf(AT['skill.rule']('quantity + 1'))).toEqual([]);
    });

    it('does not judge a check\'s `details`, which are rendered and decide nothing', () => {
        const contract = {
            entities: [{
                ...orders,
                checks: [{ name: 'big', on: [{ kind: 'verb', verb: 'create' }], expression: 'quantity > 10', details: [{ label: 'over_by', expression: 'quantity - 10' }, { label: 'sku', expression: 'sku' }] }],
            }],
        };
        expect(errorsOf(contract)).toEqual([]);
    });

    it('puts ONE complaint on an unknown field, not a second about what it yields', () => {
        // `'x' + nope` types `string` whatever `nope` is, so without the gate on the reference
        // pass the result check would restate a typo as a type error.
        const errors = errorsOf(AT.checks('\'x\' + nope'));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('references unknown field \'nope\'');
    });

    it('puts ONE complaint on an illegal operation, not a second about its result', () => {
        // The illegal sum types `unknown`, and concatenating a string onto it still types
        // `string` — so the result IS determined, and only the gate on the type pass's own
        // complaints keeps it from being reported twice.
        const errors = errorsOf(AT.checks('\'x\' + (placed_on + placed_on)'));
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('illegal temporal operation');
    });
});
