// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Every expression site is TYPED, not only reference-checked (spec 20260818 FR-007).
 *
 * Before this, the type pass ran on `compute` and on entity `checks` and nowhere else. A transition
 * rule, an event condition and a `binding.assert` were checked for *whether their references
 * resolve* and never for *whether the operation makes sense* — which is how
 * `requested_amount <= account.current_limit * 1.5`, a bare number against a coded amount,
 * published clean and then refused every write it gated.
 *
 * The sharp part is the SCOPE, not the algebra. These sites use CLOSED profiles, whose member bases
 * resolve by the profile's own roots (`persisted.amount`, `account.current_limit`). The type scope
 * `checks` uses resolves member chains by walking FIELDS, so it types such an expression `unknown` — the permissive answer — and a pass built on it would report clean over
 * exactly the expression that motivated the work. Several cases below exist only to prove the
 * entity base really resolves.
 */

import { validateContractExpressions } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

type ContractUnderTest = Parameters<typeof validateContractExpressions>[0];

const accounts: ValidatableEntity = {
    name: 'accounts',
    fields: [
        { name: 'limit', type: 'currency' },
        { name: 'score', type: 'number' },
        { name: 'opened_on', type: 'date' },
    ],
};
const requests: ValidatableEntity = {
    name: 'requests',
    fields: [
        { name: 'amount_number', type: 'number' },
        { name: 'amount_money', type: 'currency' },
        { name: 'status', type: 'enum' },
        { name: 'span', type: 'duration' },
        { name: 'account', type: 'reference', references: 'accounts' },
    ],
};
const allEntities = [accounts, requests];

const errorsOf = (contract: unknown): string[] =>
    validateContractExpressions(contract as never, allEntities, {}).errors;

describe('the other closed-profile sites are typed too', () => {
    it('an event condition on a record trigger — over its OWN roots, which exclude entity bases', () => {
        const rule = (condition: string): ContractUnderTest => ({
            entities: [{ name: 'accounts', fields: accounts.fields }, { name: 'requests', fields: requests.fields }],
            events: { rules: [{ on: 'record.updated', name: 'r', entity: 'requests', condition }] },
        });
        // An event condition's roots are the owning entity's own fields plus `persisted` — an
        // entity base is not admissible there. The SCOPE belt owns that refusal and the reference
        // pass is skipped behind it, so one mistake yields one complaint; the belt's message is the
        // better one anyway, because it also lists what the site does admit.
        const refused = errorsOf(rule('amount_number > account.limit'));
        expect(refused).toHaveLength(1);
        expect(refused[0]).toContain('identifier \'account.limit\' is not allowed at \'events.rule\'');
        // What this test is for: two own fields, one money and one not, is now a TYPE error.
        const typed = errorsOf(rule('amount_number > amount_money'));
        expect(typed).toHaveLength(1);
        expect(typed[0]).toContain('illegal money operation');
        expect(typed[0]).toContain('Event rule \'r\' on \'requests\'');
        // …and `persisted.<field>` resolves to the owning entity's field type, so it types too.
        expect(errorsOf(rule('persisted.amount_money > amount_number'))[0]).toContain('illegal money operation');
    });

    it('a `record.due` condition is typed over the record\'s own fields, and has no `persisted`', () => {
        const rule = (condition: string): ContractUnderTest => ({
            entities: [{ name: 'accounts', fields: accounts.fields }, { name: 'requests', fields: requests.fields }],
            // A time-based rule carries `field` and `offset` too; `DocEventRule` is the minimal view the table reads.
            events: { rules: [{ on: 'record.due', name: 'r', entity: 'requests', condition, ...{ field: 'due_on', offset: '-PT24H' } }] },
        });
        expect(errorsOf(rule('amount_number > 0'))).toEqual([]);
        expect(errorsOf(rule('amount_number > amount_money'))[0]).toContain('illegal money operation');
        const refused = errorsOf(rule('persisted.amount_number > 0'));
        expect(refused).toHaveLength(1);
        expect(refused[0]).toContain('persisted');
        expect(refused[0]).toContain('Event rule \'r\' on \'requests\'');
    });

    it('a `binding.assert`, whose `value` root stays permissive — the documented limit, pinned', () => {
        // A binding.assert names a related record by the reference field pointing at it.
        const withAccount: ValidatableEntity = { ...requests, fields: [...requests.fields, { name: 'account', type: 'reference', references: 'accounts' }] };
        const contract = {
            entities: [
                { name: 'accounts', fields: accounts.fields },
                {
                    name: 'requests',
                    fields: withAccount.fields.map(f => (f.name === 'amount_money'
                        ? { ...f, binding: { assert: 'value <= account.limit' } }
                        : f)),
                },
            ],
        };
        // `value` is the SITE's type, not a field's, and the site table does not carry it — so the
        // pass declines to type it rather than inventing one. This asserts the limit is where the
        // comment says it is; widening it should turn this red, deliberately.
        expect(validateContractExpressions(contract as never, [accounts, withAccount], {}).errors).toEqual([]);

        // …while a reference that IS typed at that site is still checked.
        const typed = {
            entities: [
                { name: 'accounts', fields: accounts.fields },
                {
                    name: 'requests',
                    fields: withAccount.fields.map(f => (f.name === 'amount_money'
                        ? { ...f, binding: { assert: 'account.limit > account.score' } }
                        : f)),
                },
            ],
        };
        expect(validateContractExpressions(typed as never, [accounts, withAccount], {}).errors[0]).toContain('illegal money operation');
    });

    it('a check DETAIL is typed — coverage the retired `checks`-only loop never had', () => {
        const contract = {
            entities: [
                { name: 'accounts', fields: accounts.fields },
                {
                    name: 'requests',
                    fields: requests.fields,
                    checks: [{
                        name: 'c', on: [{ kind: 'verb', verb: 'update' }], expression: 'amount_number > 0',
                        details: [{ label: 'why', expression: 'amount_money > amount_number' }],
                    }],
                },
            ],
        };
        const errors = errorsOf(contract);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('detail \'why\'');
        expect(errors[0]).toContain('illegal money operation');
    });
});

/**
 * `skill.rule` — the `rule_engine` capability's conditions, which until now were covered by NO site
 * at all. The coverage census carried them as a declared EXCLUSION ("a different language"), and it
 * was telling the truth: flow-engine parsed them itself, with no arithmetic, so
 * `requested_amount <= current_limit * 1.25` resolved the right-hand side to `undefined`, compared
 * against `NaN`, and answered false on every input — forever, silently, falling through to the
 * engine's `default`.
 *
 * Its vocabulary is not authored anywhere: it is the `input:` map of the flow steps that INVOKE the
 * capability, so the profile is built per capability from the call sites.
 */
describe('skill.rule — a rule_engine condition is validated against its callers input map', () => {
    const capability = (condition: string, invoked = true): ContractUnderTest => ({
        entities: [],
        capabilities: [{ type: 'rule_engine', name: 'policy', config: { rules: [{ condition }] } }],
        flows: invoked
            ? [{ steps: [{ capability: 'policy', input: { requested_amount: '{{a}}', current_limit: '{{b}}', credit_score: '{{c}}' } }] }]
            : [],
    });
    const errs = (condition: string, invoked = true): string[] =>
        validateContractExpressions(capability(condition, invoked), allEntities, {}).errors;

    it('ACCEPTS a condition over the keys its caller binds — arithmetic included', () => {
        expect(errs('requested_amount <= current_limit * 1.25 and credit_score >= 700')).toEqual([]);
    });

    it('REFUSES the retired dialect, so it cannot reach a running flow', () => {
        // Uppercase `AND` and `IN [...]` were the old language. They are parse errors now, and a
        // parse error at publish is the opposite of the failure mode being closed: the old
        // evaluator accepted them and answered `false`.
        expect(errs('requested_amount > 0 AND credit_score >= 700')[0]).toContain('parse error');
        expect(errs('credit_score IN [700, 800]')[0]).toContain('parse error');
    });

    it('REFUSES a name its caller does not bind — a typo used to change which rule fired', () => {
        const refused = errs('requested_amuont <= current_limit');
        // ONE complaint, from the belt that can also say what IS admissible here.
        expect(refused).toHaveLength(1);
        expect(refused[0]).toContain('identifier \'requested_amuont\' is not allowed at \'skill.rule\'');
        expect(refused[0]).toContain('use \'requested_amount\'');
    });

    it('admits the three flow roots at ONE hop and refuses a deeper path', () => {
        expect(errs('requested_amount <= state.ceiling')).toEqual([]);
        expect(errs('requested_amount <= state.account.ceiling')[0]).toContain('too many segments');
    });

    it('enforces the node and operator dimensions of its profile', () => {
        expect(errs('items.count() > 0').some(e => e.includes('\'Aggregation\' is not allowed'))).toBe(true);
        expect(errs('credit_score % 2 == 0')[0]).toContain('operator \'%\' is not allowed');
    });

    it('a capability NOTHING invokes has an empty vocabulary, so its rules cannot resolve', () => {
        // The right answer for a rule that can never run: there is no call site, so there is no
        // statement of what it may read, and every bare name in it is unresolvable.
        expect(errs('requested_amount > 0', false).length).toBeGreaterThan(0);
    });
});
