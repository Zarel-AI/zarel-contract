// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Maintainer ruling 2026-10-22 (2): a read-strategy computed field is evaluated over the
 * contract's whole scope, so a reader of its holder that may not read a reached entity whole sees a
 * value drawn from rows it cannot read. Publish refuses that unless the reader's grant on the
 * holder NAMES the field; an unrestricted grant does not. Judged through `ContractParser.parse`,
 * the door every publish goes through.
 */

import { stringify } from 'yaml';
import { ContractParser } from '../src/parser/contract-parser';
import { computedFieldDisclosureViolations } from '../src/parser/contract-validator-computed-disclosure';
import { storedContractShapeOf, type StoredContractSource } from '../src/parser/contract-validator-stored';

type Statement = string | Record<string, { fields?: { kind: 'only'; only: Array<{ field: string }> }; when?: Record<string, unknown> }>;
type Grants = Record<string, Record<string, Statement[]>>;

const named = (names: string[]): { kind: 'only'; only: Array<{ field: string }> } => ({ kind: 'only', only: names.map((field) => ({ field })) });

const ALL_CLIENT_FIELDS = ['plan', 'plan_code', 'user_count', 'has_capacity', 'stored_seats'];

/**
 * `clients` holds a navigation (`plan_code` → plans), a reverse aggregation (`user_count` → users),
 * a read field over that sibling (`has_capacity`) and a STORED aggregation (`stored_seats`), which
 * the rule does not judge. `apps.client_plan` navigates `clients.plan_code`, so it reaches plans too.
 */
function contract(grants: Grants): string {
    return stringify({
        spec_version: '1.0',
        metadata: { name: 'disclosure_test' },
        roles: [{ name: 'staff' }, { name: 'viewer' }],
        entities: [
            { name: 'plans', fields: [{ name: 'code', type: 'string' }, { name: 'seats', type: 'number' }] },
            {
                name: 'clients',
                fields: [
                    { name: 'plan', type: 'reference', references: 'plans' },
                    { name: 'plan_code', type: 'string', compute: { expression: 'plan.code', strategy: 'read' } },
                    { name: 'user_count', type: 'number', compute: { expression: 'users@client.count()', strategy: 'read' } },
                    { name: 'has_capacity', type: 'boolean', compute: { expression: 'user_count < 3', strategy: 'read' } },
                    { name: 'stored_seats', type: 'number', compute: { expression: 'plan.seats', strategy: 'write' } },
                ],
            },
            { name: 'users', fields: [{ name: 'client', type: 'reference', references: 'clients' }] },
            {
                name: 'apps',
                fields: [
                    { name: 'client', type: 'reference', references: 'clients' },
                    { name: 'client_plan', type: 'string', compute: { expression: 'client.plan_code', strategy: 'read' } },
                ],
            },
        ],
        authorization: Object.entries(grants).map(([role, byEntity]) => ({
            role,
            grants: Object.entries(byEntity).map(([entity, actions]) => ({ on: `records/${entity}`, actions: actions.map((a) => (typeof a === 'string' ? { [a]: { fields: { kind: 'all' } } } : a)) })),
        })),
    });
}

/** The refusals, one line each, or `[]` when the contract publishes. */
function refusals(grants: Grants): string[] {
    try {
        ContractParser.parse(contract(grants));
        return [];
    } catch (e) {
        const errors = (e as { errors?: string[] }).errors;
        if (!errors) throw e;
        return errors;
    }
}

const refused = (holder: string, field: string, role: string, action: string): RegExp =>
    new RegExp(`^Entity '${holder}', computed field '${field}' \\(strategy: read\\) reads .*role '${role}'.*'${action}' grant on 'records/${holder}' does not name '${field}'`);

describe('a read-strategy computed field is disclosed by name', () => {
    it('full scope: a reader that reads every reached entity whole needs to name nothing', () => {
        expect(refusals({
            staff: { clients: ['read', 'list'], plans: ['read'], users: ['read'], apps: ['read'] },
        })).toEqual([]);
    });

    it('no access: an unrestricted grant is refused for every field that reaches what the role cannot read, per action', () => {
        const errors = refusals({ viewer: { clients: ['read', 'list'] } });
        expect(errors).toHaveLength(6);
        for (const field of ['plan_code', 'user_count', 'has_capacity']) {
            expect(errors).toContainEqual(expect.stringMatching(refused('clients', field, 'viewer', 'read')));
            expect(errors).toContainEqual(expect.stringMatching(refused('clients', field, 'viewer', 'list')));
        }
        // A sibling read field reaches what the field it reads reaches.
        expect(errors.find((e) => e.includes('\'has_capacity\''))).toContain('reads \'users\'');
    });

    it('no access: naming the fields discloses them deliberately, and the publish is accepted', () => {
        expect(refusals({
            viewer: { clients: [{ read: { fields: named(ALL_CLIENT_FIELDS) } }, { list: { fields: named(ALL_CLIENT_FIELDS) } }] },
        })).toEqual([]);
    });

    it('a list that omits one field is refused for that field alone', () => {
        const fields = ALL_CLIENT_FIELDS.filter((f) => f !== 'user_count');
        expect(refusals({ viewer: { clients: [{ read: { fields: named(fields) } }] } }))
            .toEqual([expect.stringMatching(refused('clients', 'user_count', 'viewer', 'read'))]);
    });

    it('owner scope: owner reads its own rows only, so it never reads a reached entity whole', () => {
        const errors = refusals({ owner: { clients: ['read'], users: ['read'], plans: ['read'] } });
        expect(errors).toHaveLength(3);
        expect(errors).toContainEqual(expect.stringMatching(refused('clients', 'plan_code', 'owner', 'read')));
        expect(errors).toContainEqual(expect.stringMatching(refused('clients', 'user_count', 'owner', 'read')));
    });

    it('public reads whole for every principal, owner included', () => {
        const errors = refusals({ owner: { clients: ['read'], users: ['read'] }, public: { plans: ['read'] } });
        expect(errors).toEqual([
            expect.stringMatching(refused('clients', 'user_count', 'owner', 'read')),
            expect.stringMatching(refused('clients', 'has_capacity', 'owner', 'read')),
        ]);
    });

    it('mixed roles: each reader of the holder is judged on its own grants', () => {
        const errors = refusals({
            staff: { clients: ['read'], plans: ['read'], users: ['read'] },
            viewer: { clients: ['read'], plans: ['read'] },
        });
        expect(errors).toEqual([
            expect.stringMatching(refused('clients', 'user_count', 'viewer', 'read')),
            expect.stringMatching(refused('clients', 'has_capacity', 'viewer', 'read')),
        ]);
    });

    it('a navigation to a read field reaches what that field reaches', () => {
        expect(refusals({ staff: { apps: ['read'], clients: ['read'], users: ['read'] } })).toEqual([
            expect.stringMatching(refused('clients', 'plan_code', 'staff', 'read')),
            expect.stringMatching(/^Entity 'apps', computed field 'client_plan' \(strategy: read\) reads 'plans', which role 'staff'/),
        ]);
    });

    it('a stored field is not judged, and a role that does not read the holder is not a reader', () => {
        expect(refusals({
            staff: { clients: ['read'], plans: ['read'], users: ['read'] },
            viewer: { plans: ['read'] },
        })).toEqual([]);
    });

});

/**
 * An `upsert` publish keeps what a fragment omits, so the document alone cannot judge what
 * the tenant will hold. The publish defers the document check and runs the same rule over the
 * stored contract, which reaches it through `storedContractShapeOf`.
 */
describe('the rule judges the contract as stored, not only the document', () => {
    /** The loaded field shape: `field_type`, not the document's `type`. */
    type Stored = StoredContractSource;
    const stored = (grants: Grants): Stored => {
        const parsed = ContractParser.parse(contract(grants), { effectiveContractRules: 'deferred' });
        return {
            entities: parsed.entities.map((e) => ({
                name: e.name,
                fields: e.fields.map((f) => ({
                    name: f.name,
                    field_type: f.type,
                    ...(f.references !== undefined ? { references: f.references } : {}),
                    ...(f.compute !== undefined ? { compute: f.compute } : {}),
                })),
            })),
            roles: [],
            authorization: parsed.authorization,
        } as unknown as Stored;
    };

    it('`deferred` hands the check to the caller: the parse accepts, and the rule still refuses', () => {
        const grants: Grants = { viewer: { clients: ['read', 'list'] } };
        expect(refusals(grants)).toHaveLength(6);
        const parsed = ContractParser.parse(contract(grants), { effectiveContractRules: 'deferred' });
        expect(computedFieldDisclosureViolations(parsed)).toHaveLength(6);
    });

    it('an aggregation reaches its rows through the reference[] field that names them, and an entity name reaches none', () => {
        const judged = (expression: string): readonly string[] => computedFieldDisclosureViolations({
            entities: [
                { name: 'lines', fields: [{ name: 'qty', type: 'number' }] },
                {
                    name: 'orders',
                    fields: [
                        { name: 'items', type: 'reference[]', references: 'lines' },
                        { name: 'total', type: 'number', compute: { expression, strategy: 'read' } },
                    ],
                },
            ],
            roles: [{ name: 'viewer' }],
            authorization: [{ role: 'viewer', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }] }] }],
        } as never);
        expect(judged('items.sum(qty)')).toEqual([expect.stringMatching(refused('orders', 'total', 'viewer', 'read'))]);
        expect(judged('lines.sum(qty)')).toEqual([]);
    });

    it('a stored contract is refused exactly as the same document is', () => {
        // `apps.client_plan` NAVIGATES (`client.plan_code`), so it resolves only through the
        // reference field's type: a mapping that lost `field_type` would refuse less.
        const grants: Grants = { staff: { apps: ['read'], clients: ['read'], users: ['read'] } };
        expect(computedFieldDisclosureViolations(storedContractShapeOf(stored(grants)))).toEqual(refusals(grants));
        expect(refusals(grants)).toHaveLength(2);
    });

    it('two fragments that each pass the document check store what the rule refuses', () => {
        // The issue's reproduction: the entities arrive in one publish with no grant to judge, and
        // the grant in another with no computed field to judge. Each document passes; the contract
        // they leave the tenant holding does not.
        const whole = ContractParser.parse(contract({ viewer: { clients: ['read'] } }), { effectiveContractRules: 'deferred' });
        const entitiesOnly = stringify({ spec_version: '1.0', metadata: { name: 'disclosure_test' }, entities: whole.entities });
        const grantOnly = stringify({
            spec_version: '1.0',
            metadata: { name: 'disclosure_test' },
            roles: [{ name: 'viewer' }],
            authorization: [{ role: 'viewer', grants: [{ on: 'records/clients', actions: [{ read: { fields: { kind: 'all' } } }] }] }],
        });
        expect(() => ContractParser.parse(entitiesOnly)).not.toThrow();
        expect(() => ContractParser.parse(grantOnly)).not.toThrow();
        const held = stored({ viewer: { clients: ['read'] } });
        expect(computedFieldDisclosureViolations(storedContractShapeOf(held)))
            .toContainEqual(expect.stringMatching(refused('clients', 'user_count', 'viewer', 'read')));
    });

    it('a stored grant that makes the reader whole accepts what the document alone would refuse', () => {
        const document: Grants = { viewer: { clients: ['read'] } };
        expect(refusals(document)).not.toEqual([]);
        const held = stored({ viewer: { clients: ['read'], plans: ['read'], users: ['read'] } });
        expect(computedFieldDisclosureViolations(storedContractShapeOf(held))).toEqual([]);
    });
});
