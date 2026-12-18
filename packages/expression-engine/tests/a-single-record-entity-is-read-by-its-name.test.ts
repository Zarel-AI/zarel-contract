// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * FR-010: an expression in a check, a computed field or a rule engine reads a field of a single-record entity by the
 * entity's name (`credit_policy.approval_ratio`). The publish refuses a name or a field that does not resolve, a name
 * that is both a field of the declaring entity and a single-record entity (never precedence), and a stored copy of
 * it. What a base IS is `rootOf`'s, asked by every site.
 */
import { parseExpression, profileFor, profileForSkillRule, rootOf } from '@zarel-ai/expression-core';
import { recordReachOf } from '@zarel-ai/contract-model/field-types';
import { judgeContractExpressions, validateExpression, validateExpressionReferences, type ValidatableEntity } from '../src/expression-validator';
import { buildTypeScope } from '../src/type-scope';
import { computedReachOf, storedFieldCrossingOf } from '../src/computed-reach';
import { inferExpressionType } from '../src/type-inference';
import { buildDependencyGraph } from '../src/schema-analyzer';
import { personalReadOf } from '../src/personal-read';

const POLICY: ValidatableEntity = {
    name: 'credit_policy',
    records: { single: true },
    fields: [
        { name: 'approval_ratio', type: 'number' },
        { name: 'minimum_score', type: 'number' },
        { name: 'officer_note', type: 'string', personal: true },
    ],
};
const ACCOUNTS: ValidatableEntity = { name: 'credit_accounts', fields: [{ name: 'current_limit', type: 'number' }] };
const requests = (compute: { readonly expression: string; readonly strategy: 'read' | 'write' }, extra: ValidatableEntity['fields'] = []): ValidatableEntity => ({
    name: 'limit_requests',
    fields: [
        { name: 'requested_amount', type: 'number' },
        { name: 'account', type: 'reference', references: 'credit_accounts' },
        { name: 'within_policy', type: 'boolean', compute },
        ...extra,
    ],
});
const WITHIN = 'requested_amount <= account.current_limit * credit_policy.approval_ratio';
const catalog = (owner: ValidatableEntity, ...more: ValidatableEntity[]): ValidatableEntity[] => [owner, ACCOUNTS, POLICY, ...more];

describe('`rootOf`, the one resolver of a member base', () => {
    const owner = requests({ expression: WITHIN, strategy: 'read' });
    it('names a single-record entity by its name', () => {
        expect(rootOf({ entity: owner, catalog: catalog(owner), reachOf: recordReachOf }, 'credit_policy')).toEqual({ kind: 'single', entity: POLICY });
    });
    it('names a reference field and its target', () => {
        expect(rootOf({ entity: owner, catalog: catalog(owner), reachOf: recordReachOf }, 'account')).toMatchObject({ kind: 'link', many: false, target: ACCOUNTS });
    });
    it('CONTROL: an entity that is not single is no root', () => {
        expect(rootOf({ entity: owner, catalog: catalog(owner), reachOf: recordReachOf }, 'credit_accounts')).toEqual({ kind: 'unresolved' });
    });
    it('a field and a single-record entity of one name is ambiguous, never a precedence', () => {
        const shadowing = requests({ expression: 'true', strategy: 'read' }, [{ name: 'credit_policy', type: 'reference', references: 'credit_accounts' }]);
        expect(rootOf({ entity: shadowing, catalog: catalog(shadowing), reachOf: recordReachOf }, 'credit_policy').kind).toBe('ambiguous');
    });
});

describe('a computed field reads a single-record entity by its name', () => {
    it('publishes, and types the field it reads', () => {
        const owner = requests({ expression: WITHIN, strategy: 'read' });
        expect(validateExpression(WITHIN, 'limit_requests', 'within_policy', catalog(owner), {}).errors).toEqual([]);
        expect(inferExpressionType(parseExpression('credit_policy.approval_ratio'), buildTypeScope(owner, catalog(owner)))).toBe('number');
    });

    it('refuses a field the entity does not declare, naming the reference', () => {
        const owner = requests({ expression: 'credit_policy.nope > 1', strategy: 'read' });
        expect(validateExpression('credit_policy.nope > 1', 'limit_requests', 'within_policy', catalog(owner), {}).errors.join('\n'))
            .toMatch(/target entity 'credit_policy' has no field 'nope'/);
    });

    it('refuses a name that resolves to nothing, naming it', () => {
        const owner = requests({ expression: 'credit_accounts.current_limit > 1', strategy: 'read' });
        expect(validateExpression('credit_accounts.current_limit > 1', 'limit_requests', 'within_policy', catalog(owner), {}).errors.join('\n'))
            .toMatch(/navigation target 'credit_accounts' is not reachable via a reference field, and names no single-record entity/);
    });

    it('refuses a name that is a field of the declaring entity and a single-record entity, naming both', () => {
        const owner = requests({ expression: 'credit_policy.approval_ratio > 1', strategy: 'read' }, [{ name: 'credit_policy', type: 'reference', references: 'credit_accounts' }]);
        expect(validateExpression('credit_policy.approval_ratio > 1', 'limit_requests', 'within_policy', catalog(owner), {}).errors.join('\n'))
            .toMatch(/'credit_policy' names both a field of 'limit_requests' and the single-record entity 'credit_policy'/);
    });

    it('a stored (`strategy: write`) copy of it is refused: nothing rewrites it when the policy changes', () => {
        const owner = requests({ expression: WITHIN, strategy: 'write' });
        const field = owner.fields.find((f) => f.name === 'within_policy');
        expect(storedFieldCrossingOf(field as never, owner, catalog(owner))).toBeDefined();
        const judged = judgeContractExpressions({ entities: [] } as never, catalog(owner), {});
        expect(judged.errors.join('\n')).toMatch(/is stored \(strategy: write\) and reads another record \('account.current_limit'\)/);
        const onlyPolicy = requests({ expression: 'requested_amount <= credit_policy.approval_ratio', strategy: 'write' });
        expect(judgeContractExpressions({ entities: [] } as never, catalog(onlyPolicy), {}).errors.join('\n'))
            .toMatch(/reads another record \('credit_policy.approval_ratio'\)/);
    });

    it('its reach keys the single-record entity by its name, apart from a reference', () => {
        const owner = requests({ expression: WITHIN, strategy: 'read' });
        const reach = computedReachOf(parseExpression(WITHIN), owner, catalog(owner));
        expect(reach.targets.get('credit_policy')).toEqual({ kind: 'single', entity: 'credit_policy', fields: new Set(['approval_ratio']) });
        expect(reach.targets.get('account')).toEqual({ kind: 'reference', entity: 'credit_accounts', fields: new Set(['current_limit']) });
    });

    it('the dependency graph keys the read on the entity, so the field is ordered after the policy\'s own', () => {
        const owner = requests({ expression: WITHIN, strategy: 'read' });
        const graph = buildDependencyGraph(catalog(owner));
        expect(graph.detectCycles()).toBeNull();
        expect(graph.getDependencies({ entity: 'limit_requests', field: 'within_policy' })).toEqual(expect.arrayContaining([{ entity: 'credit_policy', field: 'approval_ratio' }]));
    });

    it('a personal field read through it is found', () => {
        const owner = requests({ expression: 'credit_policy.officer_note == \'x\'', strategy: 'read' });
        expect(personalReadOf(owner, catalog(owner))).toBeDefined();
    });
});

describe('a check reads a single-record entity by its name', () => {
    const owner = requests({ expression: 'true', strategy: 'read' });
    it('publishes', () => {
        expect(validateExpressionReferences(WITHIN, { profile: profileFor('checks'), owningEntity: 'limit_requests', allEntities: catalog(owner), where: 'check' })).toEqual([]);
    });
    it('refuses a field the entity does not declare', () => {
        expect(validateExpressionReferences('credit_policy.nope > 1', { profile: profileFor('checks'), owningEntity: 'limit_requests', allEntities: catalog(owner), where: 'check' }))
            .toEqual(['check: target entity \'credit_policy\' has no field \'nope\'']);
    });
});

describe('a rule engine reads a single-record entity by its name', () => {
    const profile = profileForSkillRule(new Set(['requested_amount', 'current_limit']));
    it('publishes', () => {
        expect(validateExpressionReferences('requested_amount <= current_limit * credit_policy.approval_ratio', { profile, allEntities: [POLICY], where: 'rule' })).toEqual([]);
    });
    it('refuses a field the entity does not declare, and an entity that is not single', () => {
        expect(validateExpressionReferences('credit_policy.nope > 1', { profile, allEntities: [POLICY], where: 'rule' })).toEqual(['rule: references unknown field \'credit_policy.nope\'']);
        expect(validateExpressionReferences('credit_accounts.current_limit > 1', { profile, allEntities: [POLICY, ACCOUNTS], where: 'rule' }))
            .toEqual(['rule: references \'credit_accounts.current_limit\', but \'credit_accounts\' is not a single-record entity']);
    });
    it('refuses a single-record entity named as a root of the site', () => {
        const state: ValidatableEntity = { name: 'state', records: { single: true }, fields: [{ name: 'x', type: 'number' }] };
        expect(validateExpressionReferences('state.x > 1', { profile, allEntities: [state], where: 'rule' }).join('\n')).toMatch(/names both a root of this site and the single-record entity 'state'/);
    });
    it('CONTROL: a site that reads no single-record entity refuses one', () => {
        const binding = validateExpressionReferences('value <= credit_policy.approval_ratio', { profile: profileFor('binding.assert'), owningEntity: 'limit_requests', allEntities: catalog(owner()), where: 'assert' });
        expect(binding).toEqual(['assert: references \'credit_policy.approval_ratio\', but \'credit_policy\' is not a single reference field of this entity']);
    });
});

function owner(): ValidatableEntity {
    return requests({ expression: 'true', strategy: 'read' });
}
