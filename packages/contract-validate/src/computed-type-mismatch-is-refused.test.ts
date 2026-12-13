// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-004, proven on the REAL publish path — a computed field whose expression does not yield the
 * type it declares is refused by the same `validateContractYaml` the importer's validation shares.
 *
 * The unit coverage in `expression-engine` proves the rule over hand-built entities. This proves
 * the rule is REACHED: the parser adapts a contract (a sample one below, shaped like a real subscription application's), the adaptation carries
 * the declared `type` through, and the refusal arrives with the field named. A check nobody
 * invokes is a check that does not exist, and the two questions have different answers.
 *
 * WHY THIS MUTATES `clients.plan_code` AND NOT THE FIELD THE ISSUE NAMED. That issue measured its
 * three mutants against `clients.allowed_environments`. That field's expression is
 * `plan.allowed_environments`, and `plans.allowed_environments` was `type: string` when the issue
 * was filed — so the expression yielded a determinate `string` and retyping the mirror `number`
 * was a determinate disagreement. The closed-set spec has since retyped BOTH sides `enum[]`, which
 * maps to `unknown`, so that mutant is no longer expressible on that field at all: it is
 * `unknown` against `unknown`, which this rule deliberately says nothing about. Re-measured
 * 2026-09-10 — M2 and M3 as literally written now pass, and they pass for the right reason.
 * `clients.plan_code` is `string` computed from a `string`, so it is determinate on both sides.
 *
 * Both directions, per engineering-process §4: the mutation goes red WITH THE RIGHT MESSAGE, and
 * the two known-exempt retypes stay green.
 *
 * And the commonest computed boolean, one written with `or`: `and`/`or` typed `unknown`, so
 * retyping `clients.has_agent_capacity` or `has_seat_capacity` `number` published clean. They yield
 * their operands' type when the two agree, so two comparisons yield a `boolean`.
 */
import { CONTRIBUTED_NAMES, validateContractYaml } from './index.js';

/** A contract with a plan catalog, clients that mirror their plan, and agents that mirror their client (no shipped application's file is read). */
const SAMPLE = `spec_version: '1.0'
metadata:
  name: sample_subscriptions
roles:
  - name: staff
authorization:
  - role: staff
    grants:
      - on: records/plans
        actions: [ { read: { fields: { kind: all } } }, { list: { fields: { kind: all } } } ]
      - on: records/clients
        actions: [ { read: { fields: { kind: all } } }, { list: { fields: { kind: all } } } ]
      - on: records/agents
        actions: [ { read: { fields: { kind: all } } }, { list: { fields: { kind: all } } } ]
entities:
  - name: plans
    fields:
      - name: plan_code
        type: string
        required: true
      - name: max_agents
        type: number
  - name: clients
    fields:
      - name: plan
        type: reference
        references: plans
      - name: plan_code
        type: string
        compute:
          expression: plan.plan_code
          strategy: read
          cache: false
      - name: max_agents
        type: number
        compute:
          expression: plan.max_agents
          strategy: read
          cache: false
      - name: agent_count
        type: number
        compute:
          expression: agents@client.count()
          strategy: read
          cache: false
      - name: has_agent_capacity
        type: boolean
        compute:
          expression: max_agents == null or agent_count < max_agents
          strategy: read
          cache: false
  - name: agents
    fields:
      - name: client
        type: reference
        references: clients
      - name: plan_code
        type: string
        compute:
          expression: client.plan_code
          strategy: read
          cache: false
`;
/** `clients.plan_code`, verbatim — declared `string`, computed from `plans.plan_code` (a `string`). */
const DECLARATION = `      - name: plan_code
        type: string
        compute:
          expression: plan.plan_code`;

function retypedPlanCode(type: string): string {
    const mutated = SAMPLE.replace(DECLARATION, DECLARATION.replace('type: string', `type: ${type}`));
    // A mutation that did not apply produces a green run over the unmutated corpus, which is the
    // one failure mode a mutation test cannot survive.
    expect(mutated).not.toEqual(SAMPLE);
    return mutated;
}

describe('a computed field that does not yield its declared type is refused at publish', () => {
    it('the unmutated contract publishes clean (the control)', () => {
        expect(validateContractYaml(SAMPLE, CONTRIBUTED_NAMES).errors).toEqual([]);
    });

    it.each(['number', 'boolean'])('retyped `%s` over a string expression: REFUSED', (type) => {
        const result = validateContractYaml(retypedPlanCode(type), CONTRIBUTED_NAMES);
        expect(result.ok).toBe(false);
        expect(result.errors).toContain(
            `Field 'plan_code' on 'clients': declares type '${type}' but its expression yields 'string'`,
        );
    });

    it('the refusal reaches the DOWNSTREAM mirror too, not just the field edited', () => {
        // `agents.plan_code` is computed as `client.plan_code`, so retyping the client field
        // changes what the agent field's expression yields. Both are named, because an author
        // handed only the first would fix it and meet the second on the next round trip.
        expect(validateContractYaml(retypedPlanCode('number'), CONTRIBUTED_NAMES).errors).toContain(
            'Field \'plan_code\' on \'agents\': declares type \'string\' but its expression yields \'number\'',
        );
    });

    it.each([
        ['markdown', 'string-backed, so a string expression satisfies it'],
        ['geolocation', 'json-backed → `unknown`, so nothing is determined to disagree'],
    ])('retyped `%s` stays green — %s', (type) => {
        expect(validateContractYaml(retypedPlanCode(type), CONTRIBUTED_NAMES).errors).toEqual([]);
    });
});

describe('a computed boolean written with `or` is held to its declared type', () => {
    it.each([
        ['has_agent_capacity', 'max_agents == null or agent_count < max_agents'],
    ])('`clients.%s` retyped `number` over `%s`: REFUSED', (field, expression) => {
        const declaration = `      - name: ${field}\n        type: boolean\n        compute:\n          expression: ${expression}`;
        expect(SAMPLE).toContain(declaration);
        const result = validateContractYaml(SAMPLE.replace(declaration, declaration.replace('type: boolean', 'type: number')), CONTRIBUTED_NAMES);
        expect(result.ok).toBe(false);
        expect(result.errors).toContain(`Field '${field}' on 'clients': declares type 'number' but its expression yields 'boolean'`);
    });
});
