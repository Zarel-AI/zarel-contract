// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0152 D6, QI-9: an entity of `records.writer: sync` mirrors an external system, so publish refuses
 * whatever would make the mirror diverge from its source, and every grant that writes it another way.
 * Judged through `ContractParser.parse`, the door every publish goes through, and over the stored shape.
 */
import { stringify } from 'yaml';
import { ContractParser } from '../src/parser/contract-parser';
import { recordWriterViolations } from '../src/parser/contract-validator-record-writer';
import { storedContractShapeOf, type StoredContractSource } from '../src/parser/contract-validator-stored';

const SYNC = { key: 'account_number', source: 'https://core.bank.example/limits' };

interface Overrides {
    readonly sync?: unknown;
    readonly entity?: Record<string, unknown>;
    readonly fields?: ReadonlyArray<Record<string, unknown>>;
    readonly authorization?: ReadonlyArray<Record<string, unknown>>;
}

const document = (overrides: Overrides = {}): string => stringify({
    spec_version: '1.0',
    metadata: { name: 'sync_test' },
    roles: [{ name: 'core_sync' }, { name: 'staff' }],
    entities: [
        { name: 'customers', fields: [{ name: 'title', type: 'string' }] },
        {
            name: 'credit_limits',
            records: { writer: 'sync', sync: overrides.sync === undefined ? SYNC : overrides.sync },
            fields: [
                { name: 'account_number', type: 'string', constraints: { unique: true } },
                { name: 'approved_amount', type: 'number' },
                ...(overrides.fields ?? []),
            ],
            ...overrides.entity,
        },
    ],
    authorization: overrides.authorization ?? [
        { role: 'core_sync', grants: [{ on: 'records/credit_limits', actions: [{ sync: {} }, { read: { fields: { kind: 'all' } } }] }] },
    ],
});

const refusalOf = (overrides: Overrides): string => {
    try {
        ContractParser.parse(document(overrides));
    } catch (error) {
        return JSON.stringify((error as { errors?: unknown }).errors) ?? (error as Error).message;
    }
    throw new Error('it published');
};

describe('a synced entity is written only by the sync (ADR-0152 D6)', () => {
    it('CONTROL: a synced entity with its verb publishes, and round-trips', () => {
        const parsed = ContractParser.parse(document());
        expect(parsed.entities.find((e) => e.name === 'credit_limits')?.records).toEqual({ writer: 'sync', sync: SYNC });
    });

    it('refuses `sync` on `users`, whose people no external event may write', () => {
        const refusals = recordWriterViolations({
            entities: [{ name: 'users', records: { writer: 'sync', sync: SYNC }, fields: [{ name: 'account_number', type: 'string', constraints: { unique: true } }] }],
        } as never);
        expect(refusals.join()).toContain('\'users\' holds the people who sign in');
    });

    it('CONTROL: `read` and `list` granted to a role, or to `public`, are ordinary on it', () => {
        expect(() => ContractParser.parse(document({
            authorization: [
                { role: 'core_sync', grants: [{ on: 'records/credit_limits', actions: [{ sync: {} }] }] },
                { role: 'staff', grants: [{ on: 'records/credit_limits', actions: [{ read: { fields: { kind: 'all' } } }, { list: { fields: { kind: 'all' } } }] }] },
                { role: 'public', grants: [{ on: 'records/credit_limits', actions: [{ read: { fields: { kind: 'all' } } }] }] },
            ],
        }))).not.toThrow();
    });

    describe('the declaration', () => {
        it.each([
            ['a key no field holds', { sync: { ...SYNC, key: 'nope' } }, 'key \'nope\' does not exist'],
            ['a key that is not unique', { sync: { ...SYNC, key: 'approved_amount' } }, 'an unconditional constraints.unique: true'],
            ['a computed key', { sync: { ...SYNC, key: 'derived' }, fields: [{ name: 'derived', type: 'string', constraints: { unique: true }, compute: { expression: 'account_number', strategy: 'read' } }] }, 'is computed'],
            ['a key that is no one piece of text', { sync: { ...SYNC, key: 'where' }, fields: [{ name: 'where', type: 'address', personal: false, constraints: { unique: true } }] }, 'is a \'address\''],
            ['a key a write rewrites', { sync: { ...SYNC, key: 'since' }, fields: [{ name: 'since', type: 'date', constraints: { unique: true } }] }, 'is a \'date\''],
            ['a field a read would overwrite', { fields: [{ name: 'synced_at', type: 'string' }] }, 'its field \'synced_at\''],
            ['checks', { entity: { checks: [{ name: 'held', on: [{ kind: 'verb', verb: 'update' }], expression: 'approved_amount > 1', message: 'held' }] } }, 'and checks'],
            ['a reference field', { fields: [{ name: 'customer', type: 'reference', references: 'customers' }] }, 'is a \'reference\''],
            ['a reference[] field', { fields: [{ name: 'customers_of', type: 'reference[]', references: 'customers' }] }, 'is a \'reference[]\''],
            ['a binding', { fields: [{ name: 'note', type: 'string', binding: { kind: 'assert', rule: 'value != null' } }] }, 'declares a binding'],
            ['a stored computed field', { fields: [{ name: 'doubled', type: 'number', compute: { expression: 'approved_amount * 2', strategy: 'write' } }] }, 'strategy: write'],
            ['transitions', { fields: [{ name: 'status', type: 'enum', options: ['a', 'b'], transitions: [{ name: 'a->b' }] }] }, 'declares transitions'],
        ] as const)('refuses %s', (_case, overrides, why) => {
            expect(refusalOf(overrides as Overrides)).toContain(why);
        });

        it.each([
            ['a source that is no absolute URI', { ...SYNC, source: 'limits' }],
            ['a key it does not name', { source: SYNC.source }],
            ['an unknown member', { ...SYNC, mode: 'push' }],
        ])('refuses %s', (_case, sync) => {
            expect(() => ContractParser.parse(document({ sync }))).toThrow();
        });

        it('refuses `writer: sync` with no `records.sync`, and `records.sync` beside another writer', () => {
            expect(refusalOf({ entity: { records: { writer: 'sync' } } })).toContain('declares records.writer: sync and states no records.sync: {key, source}');
            expect(refusalOf({ entity: { records: { sync: SYNC } } })).toContain('states records.sync, which only an entity of records.writer: sync states');
        });

        it('refuses `writer: capability` in a tenant\'s contract: only a capability\'s bundle states it', () => {
            expect(refusalOf({ entity: { records: { writer: 'capability' } } })).toContain('records.writer: capability is stated only by the capability');
        });

        it('CONTROL: a read-strategy computed field reads the mirror\'s own values', () => {
            expect(() => ContractParser.parse(document({
                fields: [{ name: 'doubled', type: 'number', compute: { expression: 'approved_amount * 2', strategy: 'read' } }],
            }))).not.toThrow();
        });
    });

    describe('the grants', () => {
        it.each(['create', 'update', 'delete'])('refuses a `%s` grant on it', (verb) => {
            expect(refusalOf({ authorization: [{ role: 'staff', grants: [{ on: 'records/credit_limits', actions: [{ [verb]: { fields: { kind: 'all' } } }] }] }] }))
                .toContain(`holds '${verb}' on 'records/credit_limits', whose records only the sync door writes`);
        });

        // A pseudo-role is refused `assign_owner` on every entity already, so the case is a role's.
        it('refuses an `assign_owner` grant on it: no synced row is in a person\'s owner scope', () => {
            expect(refusalOf({ authorization: [{ role: 'staff', grants: [{ on: 'records/credit_limits', actions: [{ assign_owner: {} }] }] }] }))
                .toContain('Role \'staff\' holds \'assign_owner\' on \'records/credit_limits\'');
        });

        it.each(['read', 'list'])('refuses `%s` granted to `owner`, which would answer empty with no error', (verb) => {
            expect(refusalOf({ authorization: [{ role: 'owner', grants: [{ on: 'records/credit_limits', actions: [{ [verb]: { fields: { kind: 'all' } } }] }] }] }))
                .toContain(`'${verb}' on 'records/credit_limits' cannot be granted to 'owner'`);
        });

        it('CONTROL: `assign_owner` and an `owner` read stay ordinary on an entity that is not synced', () => {
            expect(() => ContractParser.parse(document({
                authorization: [
                    { role: 'core_sync', grants: [{ on: 'records/credit_limits', actions: [{ sync: {} }] }] },
                    { role: 'staff', grants: [{ on: 'records/customers', actions: [{ create: { fields: { kind: 'all' } } }, { assign_owner: {} }] }] },
                    { role: 'owner', grants: [{ on: 'records/customers', actions: [{ read: { fields: { kind: 'all' } } }, { list: { fields: { kind: 'all' } } }] }] },
                ],
            }))).not.toThrow();
        });

        it('refuses `sync` on an entity that is not synced', () => {
            expect(refusalOf({ authorization: [{ role: 'core_sync', grants: [{ on: 'records/customers', actions: [{ sync: {} }] }] }] }))
                .toContain('that entity\'s records are not written by sync');
        });

        it.each(['public', 'owner'])('refuses `sync` granted to `%s`', (role) => {
            expect(refusalOf({ authorization: [{ role, grants: [{ on: 'records/credit_limits', actions: [{ sync: {} }] }] }] }))
                .toMatch(/only an integration/);
        });

        it.each([
            ['fields', { fields: ['approved_amount'] }],
            ['when', { when: { owner: true } }],
        ])('`sync` takes no `%s`', (_qualifier, qualifiers) => {
            expect(() => ContractParser.parse(document({
                authorization: [{ role: 'core_sync', grants: [{ on: 'records/credit_limits', actions: [{ sync: qualifiers }] }] }],
            }))).toThrow();
        });
    });

    it('a stored contract is refused exactly as the same document is', () => {
        const parsed = ContractParser.parse(document({
            authorization: [
                { role: 'staff', grants: [{ on: 'records/credit_limits', actions: [{ update: { fields: { kind: 'all' } } }, { assign_owner: {} }] }] },
                { role: 'owner', grants: [{ on: 'records/credit_limits', actions: [{ list: { fields: { kind: 'all' } } }] }] },
            ],
        }), { effectiveContractRules: 'deferred' });
        const stored = {
            ...parsed,
            entities: parsed.entities.map((entity) => ({
                ...entity,
                fields: [
                    ...entity.fields.map((field) => ({ ...field, field_type: field.type })),
                    ...(entity.name === 'credit_limits' ? [{ name: 'bound', field_type: 'string', binding: { kind: 'assert', rule: 'value != null' } }] : []),
                ],
            })),
        } as unknown as StoredContractSource;
        const refusals = recordWriterViolations(storedContractShapeOf(stored));
        expect(refusals).toEqual(expect.arrayContaining([
            expect.stringContaining('whose records only the sync door writes'),
            expect.stringContaining('Role \'staff\' holds \'assign_owner\' on \'records/credit_limits\''),
            expect.stringContaining('\'list\' on \'records/credit_limits\' cannot be granted to \'owner\''),
            expect.stringContaining('\'bound\' declares a binding'),
        ]));
    });
});
