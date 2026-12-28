// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A runtime authority is granted as a verb on the resource it is about (ADR-0157): the parser admits each declared
 * resource with its own verbs and no other, a `providers` selector where the verb takes one, and refuses a pseudo-role
 * what its declaration says a pseudo-role never holds. A flow admits `read` and `answer` beside the collection's, and a
 * record `erase` on an entity an erasure takes.
 */
import {
    AUTHORIZATION_PATH_TEMPLATES,
    NEVER_ENFORCED_SYSTEM_ACTIONS,
    RETIRED_SYSTEM_ACTIONS,
    RUNTIME_RESOURCES,
    RUNTIME_RESOURCE_VERBS,
    actionsOfPath,
    buildAuthorizationConfig,
    classifyOnPath,
    iterateGrants,
    onPathName,
    onPathToPublishedPath,
    publishedPathToOnPath,
    qualifiersFor,
    type AuthorizationConfig,
} from '@zarel-ai/contract-model/authoring/schemas';
import { ContractParser } from '../src/authoring';
import { AuthorizationSchema, grantStatementsSchema, pseudoRoleRefusal } from '../src/parser/authorization-schemas';
import { personalDataViolations } from '../src/parser/contract-validator-personal';

const messagesOf = (input: unknown): string[] => {
    const result = AuthorizationSchema.safeParse(input);
    return result.success ? [] : result.error.issues.map((issue) => issue.message);
};

const statementFor = (path: string, verb: string): Record<string, unknown> =>
    ({ [verb]: qualifiersFor('runtime', verb, path).includes('providers') ? { providers: { kind: 'all' } } : {} });

describe('a runtime resource is an on-path of its own kind', () => {
    it('classifies every declared path as runtime, whatever prefix it starts with', () => {
        for (const resource of RUNTIME_RESOURCES) {
            expect(classifyOnPath(resource.path)).toBe('runtime');
            expect(onPathName(resource.path)).toBeUndefined();
        }
        // The item of a collection keeps its family; the collection is the runtime node.
        expect(classifyOnPath('flows/instances/onboarding')).toBe('flows');
        expect(classifyOnPath('records/orders')).toBe('records');
        expect(classifyOnPath('channels/whatsapp')).toBe('channels');
        // A flow named `instances` is an item, never the collection.
        expect(classifyOnPath('flows/instances/instances')).toBe('flows');
    });

    it('admits every declared verb of every resource, and parses to a grant that names nothing', () => {
        const auth = [{
            role: 'admin',
            grants: RUNTIME_RESOURCES.map((resource) => ({
                on: resource.path,
                actions: resource.verbs.map(({ verb }) => statementFor(resource.path, verb)),
            })),
        }];
        expect(messagesOf(auth)).toEqual([]);
        const grants = [...iterateGrants(auth as unknown as AuthorizationConfig)];
        expect(grants).toHaveLength(RUNTIME_RESOURCES.reduce((count, resource) => count + resource.verbs.length, 0));
        expect(grants.every((grant) => grant.kind === 'runtime' && grant.name === undefined)).toBe(true);
    });

    it('refuses a verb the resource does not declare, naming the ones it admits', () => {
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'flows/instances', actions: [{ trigger: {} }] }] }]))
            .toEqual(['"trigger" is not a verb of "flows/instances", which admits "read", "answer"']);
        // `read` is a verb of the family and not of this path.
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'records', actions: [{ read: {} }] }] }]))
            .toEqual(['"read" is not a verb of "records", which admits "assign_owner"']);
        expect(actionsOfPath('runtime', 'payments/transactions')).toEqual(['retry']);
    });

    it('refuses on every resource each verb another resource declares and it does not', () => {
        for (const resource of RUNTIME_RESOURCES) {
            const admitted = resource.verbs.map(({ verb }) => verb);
            expect(actionsOfPath('runtime', resource.path)).toEqual(admitted);
            for (const verb of RUNTIME_RESOURCE_VERBS.filter((candidate) => !admitted.includes(candidate))) {
                // On `system` a retired action is answered with its successor; no verb of another resource is one.
                expect({ on: resource.path, verb, messages: messagesOf([{ role: 'admin', grants: [{ on: resource.path, actions: [{ [verb]: {} }] }] }]) })
                    .toEqual({ on: resource.path, verb, messages: [`"${verb}" is not a verb of "${resource.path}", which admits ${admitted.map((name) => `"${name}"`).join(', ')}`] });
            }
        }
    });

    it('refuses an on-path no table declares', () => {
        expect(AuthorizationSchema.safeParse([{ role: 'admin', grants: [{ on: 'audit/everything', actions: [{ read: {} }] }] }]).success).toBe(false);
        expect(AuthorizationSchema.safeParse([{ role: 'admin', grants: [{ on: 'credentials/secret', actions: [{ read: {} }] }] }]).success).toBe(false);
    });

    it('publishes a literal route per resource, declared before the dynamic family whose prefix it shares', () => {
        const paths = AUTHORIZATION_PATH_TEMPLATES.map((template) => template.onPath);
        expect(paths.indexOf('channels/directives')).toBeLessThan(paths.indexOf('channels/{channel_name}'));
        expect(onPathToPublishedPath('admin', 'credentials/llm_service')).toBe('/contract/authorization/admin/credentials/llm-service');
        for (const resource of RUNTIME_RESOURCES) {
            const published = onPathToPublishedPath('admin', resource.path);
            expect(publishedPathToOnPath((published as string).split('/').slice(4))).toBe(resource.path);
        }
    });
});

describe('`providers` is a selector on the verb that takes it', () => {
    const update = (qualifiers: unknown): unknown => [{ role: 'admin', grants: [{ on: 'credentials/llm_service', actions: [{ update: qualifiers }] }] }];

    it('is written always, `all` for every provider', () => {
        expect(messagesOf(update({}))).toEqual([expect.stringContaining('takes `providers`')]);
        expect(messagesOf(update({ providers: { kind: 'all' } }))).toEqual([]);
        expect(messagesOf(update({ providers: { kind: 'only', only: ['gemini', 'anthropic'] } }))).toEqual([]);
    });

    it('never selects nothing: an empty list and `none` are refused', () => {
        expect(AuthorizationSchema.safeParse(update({ providers: { kind: 'only', only: [] } })).success).toBe(false);
        expect(AuthorizationSchema.safeParse(update({ providers: { kind: 'none' } })).success).toBe(false);
    });

    it('is refused where the verb or the resource takes none', () => {
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'credentials/llm_service', actions: [{ read: { providers: { kind: 'all' } } }] }] }]))
            .toEqual(['qualifier "providers" is not applicable to "read" on a runtime on-path']);
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'credentials/payment_service', actions: [{ update: { providers: { kind: 'all' } } }] }] }]))
            .toEqual(['qualifier "providers" is not applicable to a runtime on-path']);
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' }, providers: { kind: 'all' } } }] }] }]))
            .toEqual(['qualifier "providers" is not applicable to a records on-path']);
    });

    it('is admitted on exactly the verbs whose declaration takes it, and written on each of them', () => {
        const taking: string[] = [];
        for (const resource of RUNTIME_RESOURCES) {
            for (const declared of resource.verbs) {
                const grant = (qualifiers: unknown): unknown => [{ role: 'admin', grants: [{ on: resource.path, actions: [{ [declared.verb]: qualifiers }] }] }];
                const withProviders = AuthorizationSchema.safeParse(grant({ providers: { kind: 'only', only: ['gemini'] } })).success;
                const without = AuthorizationSchema.safeParse(grant({})).success;
                expect({ on: resource.path, verb: declared.verb, withProviders, without })
                    .toEqual({ on: resource.path, verb: declared.verb, withProviders: declared.takesProviders === true, without: declared.takesProviders !== true });
                if (declared.takesProviders === true) taking.push(`${resource.path}:${declared.verb}`);
            }
        }
        expect(taking).toEqual(['credentials/llm_service:update', 'credentials/embedding_service:update']);
    });

    it('round-trips through the flat grant: a confined list stays the list, an unconfined one `all`', () => {
        const authored = [{
            role: 'admin',
            grants: [
                { on: 'credentials/embedding_service', actions: [{ read: {} }, { update: { providers: { kind: 'all' } } }] },
                { on: 'credentials/llm_service', actions: [{ update: { providers: { kind: 'only', only: ['gemini'] } } }] },
            ],
        }] as unknown as AuthorizationConfig;
        const grants = [...iterateGrants(authored)];
        expect(grants.find((grant) => grant.onPath === 'credentials/llm_service')?.providers).toEqual(['gemini']);
        expect(grants.find((grant) => grant.onPath === 'credentials/embedding_service' && grant.action === 'update')?.providers).toBeUndefined();
        expect(buildAuthorizationConfig(grants)).toEqual(authored);
    });
});

describe('`system` holds two actions, and one it held is refused naming what it became', () => {
    const onSystem = (action: string): unknown => [{ role: 'admin', grants: [{ on: 'system', actions: [{ [action]: {} }] }] }];

    it.each(['import_tenant_data', 'promote_contract'])('parses `%s`, a runtime grant on `system`', (action) => {
        expect(messagesOf(onSystem(action))).toEqual([]);
        expect([...iterateGrants(onSystem(action) as AuthorizationConfig)].map((grant) => [grant.kind, grant.onPath, grant.name, grant.action]))
            .toEqual([['runtime', 'system', undefined, action]]);
    });

    it.each(Object.entries(RETIRED_SYSTEM_ACTIONS))('refuses `%s`, naming its successor: %s', (action, successor) => {
        expect(messagesOf(onSystem(action))).toContain(`'${action}' is no action of 'system' (ADR-0157): grant ${successor}.`);
    });

    it.each([...NEVER_ENFORCED_SYSTEM_ACTIONS])('refuses `%s`, which no door ever enforced, with no successor', (action) => {
        expect(messagesOf(onSystem(action)))
            .toContain(`'${action}' is no action of 'system' (ADR-0157): no door ever enforced it, so a grant of it granted nothing. Delete the statement.`);
    });

    it('names the successor wherever the retired word is written: the closed set of actions refuses the name before its on-path is read', () => {
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'audit/traces', actions: [{ view_traces: {} }] }] }]))
            .toContain('\'view_traces\' is no action of \'system\' (ADR-0157): grant `read` on `audit/traces`.');
    });

    it('answers a word no root ever held as an unknown action, with no successor to name', () => {
        const messages = messagesOf(onSystem('delete_everything'));
        expect(messages).not.toEqual([]);
        expect(messages.join('\n')).not.toContain('ADR-0157');
    });

    it('answers a whole document the same way: the parser names the successor of a retired action', () => {
        const document = [
            'spec_version: "1.0"',
            'metadata:',
            '  name: test-tenant-retired',
            'roles:',
            '  - name: auditor',
            'entities:',
            '  - name: notes',
            '    fields:',
            '      - name: title',
            '        type: string',
            'authorization:',
            '  - role: auditor',
            '    grants:',
            '      - on: system',
            '        actions:',
            '          - view_traces: {}',
        ].join('\n');
        expect(() => ContractParser.parse(document)).toThrow(/'view_traces' is no action of 'system' \(ADR-0157\): grant `read` on `audit\/traces`\./);
        expect(() => ContractParser.parse(document.replace('view_traces', 'promote_contract'))).not.toThrow();
    });

    it('takes no qualifier: `conditions` is no key of a statement, and `when` names a field of a record', () => {
        expect(AuthorizationSchema.safeParse([{ role: 'admin', grants: [{ on: 'system', actions: [{ import_tenant_data: { conditions: {} } }] }] }]).success).toBe(false);
        expect(messagesOf([{ role: 'admin', grants: [{ on: 'system', actions: [{ import_tenant_data: { when: 'is_mine' } }] }] }]))
            .toEqual(expect.arrayContaining(['`when` names a boolean field of a record: a runtime on-path takes none']));
    });
});

describe('what a pseudo-role never holds is stated beside the verb', () => {
    it.each(['owner', 'public'])('refuses %s every verb its resource marks, in the declaration\'s words', (role) => {
        for (const resource of RUNTIME_RESOURCES) {
            for (const declared of resource.verbs) {
                expect(pseudoRoleRefusal('runtime', declared.verb, role, resource.path)).toBe(declared.refusedToPseudoRoles);
                const messages = messagesOf([{ role, grants: [{ on: resource.path, actions: [statementFor(resource.path, declared.verb)] }] }]);
                expect(messages).toEqual(declared.refusedToPseudoRoles === undefined ? [] : [`"${declared.verb}" ${declared.refusedToPseudoRoles}, which a pseudo-role ("${role}") can never hold`]);
            }
        }
    });

    it.each(['owner', 'public'])('refuses %s `answer` on one flow and `erase` on an entity, and leaves it `read` on a flow', (role) => {
        expect(messagesOf([{ role, grants: [{ on: 'flows/instances/onboarding', actions: [{ answer: {} }] }] }]))
            .toEqual([`"answer" resumes a run someone else started, which a pseudo-role ("${role}") can never hold`]);
        expect(messagesOf([{ role, grants: [{ on: 'records/customers', actions: [{ erase: {} }] }] }]))
            .toEqual([`"erase" destroys a data subject's key, which nothing undoes, which a pseudo-role ("${role}") can never hold`]);
        expect(messagesOf([{ role, grants: [{ on: 'flows/instances/onboarding', actions: [{ read: {} }] }] }])).toEqual([]);
    });
});

describe('a flow admits `read` and `answer`, and an entity an erasure takes admits `erase`', () => {
    it('parses the item grants, each naming its flow', () => {
        const auth = [{ role: 'integration', grants: [{ on: 'flows/instances/onboarding', actions: [{ read: {} }, { answer: {} }] }] }];
        expect(messagesOf(auth)).toEqual([]);
        expect([...iterateGrants(auth as unknown as AuthorizationConfig)].map((grant) => [grant.kind, grant.name, grant.action]))
            .toEqual([['flows', 'onboarding', 'read'], ['flows', 'onboarding', 'answer']]);
    });

    it('takes no qualifier on `erase`: the HTTP door\'s statements schema refuses one as the document does', () => {
        expect(grantStatementsSchema('records', 'records/customers').safeParse([{ erase: {} }]).success).toBe(true);
        expect(grantStatementsSchema('records', 'records/customers').safeParse([{ erase: { fields: { kind: 'all' } } }]).success).toBe(false);
    });

    const entity = (name: string, extra: Record<string, unknown>): never => ({ name, fields: [], ...extra }) as never;
    const erase = (name: string): AuthorizationConfig => [{ role: 'dpo', grants: [{ on: `records/${name}`, actions: [{ erase: {} }] }] }] as unknown as AuthorizationConfig;

    it('is granted on the data subject entity, and on `users` bound to no subject', () => {
        expect(personalDataViolations({ entities: [entity('customers', { data_subject: true })], authorization: erase('customers') })).toEqual([]);
        expect(personalDataViolations({ entities: [entity('users', {})], authorization: erase('users') })).toEqual([]);
    });

    it('is refused on any other entity, naming the one an erasure takes', () => {
        expect(personalDataViolations({ entities: [entity('customers', { data_subject: true }), entity('orders', {})], authorization: erase('orders') }))
            .toEqual(['Role \'dpo\' holds \'erase\' on \'records/orders\', whose records are not data subjects of their own: an erasure takes a record of the entity that declares data_subject (\'customers\').']);
    });
});
