// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An external MCP tool's guard is an expression site of its own, validated at publish.
 *
 * It reads the call's arguments as `args.<name>`, one hop, and nothing else: there is no record and
 * no entity behind a tool call. A guard reaching for anything else is refused at publish, naming it.
 *
 * The arguments are the tool's DECLARED inputs, so `args.<name>` is resolved and typed at
 * publish as a field is: an undeclared argument is refused, a `currency` argument is a coded amount,
 * and an opaque `json` argument is never read.
 */
import { validateContractExpressions } from '../src/expression-validator';

const INPUTS = [
    { name: 'amount_cents', type: 'number' },
    { name: 'currency', type: 'string' },
    { name: 'amount', type: 'currency' },
    { name: 'metadata', type: 'json' },
];

const withGuard = (expression: string): Parameters<typeof validateContractExpressions>[0] => ({
    entities: [],
    mcp_servers: [{
        namespace: 'stripe',
        allowed_tools: [{ name: 'create_charge', inputs: INPUTS, checks: [{ name: 'big_charge', expression }] }],
    }],
});

const verdict = (expression: string): ReturnType<typeof validateContractExpressions> =>
    validateContractExpressions(withGuard(expression), [], {} as Parameters<typeof validateContractExpressions>[2]);

describe('mcp_tool.check — a tool guard reads `args.<name>` and nothing else', () => {
    it.each(['args.amount_cents > 100000', 'args.currency == \'usd\' and args.amount_cents >= 5000', 'true'])(
        'publishes `%s`', (expression) => {
            expect(verdict(expression)).toEqual({ valid: true, errors: [] });
        },
    );

    it.each([
        ['a bare field', 'amount_cents > 1', 'identifier \'amount_cents\' is not allowed at \'mcp_tool.check\''],
        ['an entity', 'orders.total > 1', 'identifier \'orders.total\' is not allowed at \'mcp_tool.check\''],
        ['a second hop', 'args.card.last4 == 1', 'identifier \'args.card.last4\' has too many segments for \'mcp_tool.check\''],
        ['the pre-change record', 'persisted.amount > 1', 'identifier \'persisted.amount\' is not allowed at \'mcp_tool.check\''],
    ])('refuses %s, naming the check', (_label, expression, message) => {
        const result = verdict(expression);
        expect(result.valid).toBe(false);
        expect(result.errors).toEqual([expect.stringContaining(`Check 'stripe.create_charge.big_charge': ${message}`)]);
    });
});

describe('mcp_tool.check — `args.<name>` is a declared input, typed as its field type', () => {
    const refused = (expression: string): string[] => {
        const result = verdict(expression);
        expect(result.valid).toBe(false);
        return result.errors;
    };

    it('refuses an argument the tool does not declare, naming it', () => {
        expect(refused('args.amout_cents > 100')).toEqual([
            'Check \'stripe.create_charge.big_charge\': references unknown field \'amout_cents\'',
        ]);
    });

    it('refuses any argument of a tool that declares none', () => {
        const contract = {
            entities: [],
            mcp_servers: [{ namespace: 'stripe', allowed_tools: [{ name: 'ping', checks: [{ name: 'g', expression: 'args.x == 1' }] }] }],
        };
        const result = validateContractExpressions(contract, [], {} as Parameters<typeof validateContractExpressions>[2]);
        expect(result.errors).toEqual(['Check \'stripe.ping.g\': references unknown field \'x\'']);
    });

    it('types a currency argument as a coded amount: compared with a bare number it is refused', () => {
        const errors = refused('args.amount > 100');
        expect(errors).toHaveLength(1);
        expect(errors[0]).toMatch(/^Check 'stripe\.create_charge\.big_charge': /);
        expect(errors[0]).toMatch(/currency/);
    });

    it('refuses reading an opaque json argument', () => {
        expect(refused('args.metadata == \'x\'')).toEqual([
            'Check \'stripe.create_charge.big_charge\': reads \'args.metadata\', which is declared json: nothing declares what is inside it, so a guard cannot read it',
        ]);
    });
});

/**
 * ADR-0152 D5 — a guard reads who the call is for, `actor.<member>`, and a `reference` argument as
 * the field it SENDS; an argument's `assert` reads `value`, `actor.<member>` and
 * `<referenceArgument>.<field>`, the record that argument names.
 */
describe('ADR-0152 D5 — `actor` and reference arguments at the tool sites', () => {
    const accounts = {
        name: 'accounts',
        fields: [
            { name: 'number', type: 'string' },
            { name: 'owner', type: 'string' },
            { name: 'limit', type: 'number' },
            { name: 'balance', type: 'currency' },
            { name: 'branch', type: 'reference', references: 'branches' },
        ],
    };
    const inputs = [
        { name: 'account', type: 'reference', references: 'accounts', send: 'number' },
        { name: 'statement', type: 'reference', references: 'accounts', send: 'balance' },
        { name: 'customer', type: 'string' },
        { name: 'amount', type: 'number' },
        { name: 'fee', type: 'currency' },
    ];
    const contract = (tool: Record<string, unknown>): Parameters<typeof validateContractExpressions>[0] => ({
        entities: [accounts] as never,
        mcp_servers: [{ namespace: 'bank', allowed_tools: [{ name: 'balance', ...tool }] }] as never,
    });
    const errorsOf = (tool: Record<string, unknown>): string[] =>
        validateContractExpressions(contract(tool), [accounts], {} as Parameters<typeof validateContractExpressions>[2]).errors;
    const guard = (expression: string): string[] => errorsOf({ inputs, checks: [{ name: 'g', expression }] });
    const assertOn = (input: string, expression: string): string[] =>
        errorsOf({ inputs: inputs.map((i) => (i.name === input ? { ...i, binding: { assert: expression } } : i)) });

    it.each(['actor.user_name == args.customer', 'actor.tenant_name != args.customer'])('a guard publishes `%s`', (expression) => {
        expect(guard(expression)).toEqual([]);
    });

    it('a guard refuses a member actor does not have, naming it', () => {
        expect(guard('actor.roles == args.customer')).toEqual([
            expect.stringContaining('Check \'bank.balance.g\': \'actor\' has no member \'roles\''),
        ]);
    });

    // Typed as the SENT field: a `currency` balance is a coded amount, which a bare number is not.
    it('a guard reads a reference argument as the field it sends, typed as that field', () => {
        expect(guard('args.account == \'ES12\'')).toEqual([]);
        expect(guard('args.statement > 5')).toEqual([expect.stringMatching(/^Check 'bank\.balance\.g': .*currency/)]);
    });

    it.each([
        ['customer', 'value == actor.user_name'],
        ['amount', 'value <= account.limit'],
        ['account', 'account.owner == actor.user_name'],
    ])('an assert on %s publishes `%s`', (input, expression) => {
        expect(assertOn(input, expression)).toEqual([]);
    });

    it.each([
        ['a field of a record no reference argument names', 'amount', 'value <= customer.limit', /'customer' is not a single reference field/],
        ['a field the referenced entity lacks', 'amount', 'value <= account.nope', /unknown field 'account\.nope'/],
        ['the call\'s arguments', 'amount', 'value <= args.amount', /'args\.amount'/],
        ['a member actor does not have', 'customer', 'value == actor.role', /'actor' has no member 'role'/],
    ])('an assert refuses %s', (_label, input, expression, message) => {
        expect(assertOn(input, expression)).toEqual([expect.stringMatching(message)]);
    });

    // A fragment publishing only `mcp_servers` names an entity only storage holds: the reference
    // itself is judged over the stored contract, and the expression pass adds no second complaint.
    it('an assert over a reference whose entity the catalog does not hold is the reference pass\'s, not this one\'s', () => {
        const fragment = { entities: [], mcp_servers: contract({ inputs: inputs.map((i) => (i.name === 'amount' ? { ...i, binding: { assert: 'value <= account.limit' } } : i)) }).mcp_servers };
        expect(validateContractExpressions(fragment as never, [], {} as Parameters<typeof validateContractExpressions>[2]).errors).toEqual([]);
    });

    it('an assert is typed: `value` is the argument as declared', () => {
        expect(assertOn('fee', 'value > 5')).toEqual([expect.stringMatching(/^Constraint on 'bank\.balance' argument 'fee': .*currency/)]);
    });
});
