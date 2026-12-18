// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An entity of `records.writer: data_file` belongs to the tenant's data file, whose restore writes
 * each of its rows, so publish refuses every role a grant that writes one, and what a restore could
 * not move honestly. Judged through `ContractParser.parse`, the door every publish goes through, and
 * over the stored shape.
 */
import { stringify } from 'yaml';
import { ContractParser } from '../src/parser/contract-parser';
import { recordWriterViolations } from '../src/parser/contract-validator-record-writer';
import { storedContractShapeOf, type StoredContractSource } from '../src/parser/contract-validator-stored';

interface Overrides {
    readonly entity?: Record<string, unknown>;
    readonly fields?: ReadonlyArray<Record<string, unknown>>;
    readonly authorization?: ReadonlyArray<Record<string, unknown>>;
}

const document = (overrides: Overrides = {}): string => stringify({
    spec_version: '1.0',
    metadata: { name: 'seed_test' },
    roles: [{ name: 'staff' }],
    entities: [{
        name: 'tiers',
        records: { writer: 'data_file' },
        fields: [
            { name: 'code', type: 'string', constraints: { unique: true } },
            { name: 'cap', type: 'number' },
            ...(overrides.fields ?? []),
        ],
        ...overrides.entity,
    }],
    authorization: overrides.authorization ?? [
        { role: 'staff', grants: [{ on: 'records/tiers', actions: [{ read: { fields: { kind: 'all' } } }, { list: { fields: { kind: 'all' } } }] }] },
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

describe('an entity its data file writes is written by no role', () => {
    it('CONTROL: an entity its data file writes, which anyone may read, publishes, and keeps its declaration', () => {
        const parsed = ContractParser.parse(document());
        expect(parsed.entities.find((e) => e.name === 'tiers')?.records).toEqual({ writer: 'data_file' });
    });

    it.each(['create', 'update', 'delete'])('refuses `%s` on it, to a role and to the owner', (action) => {
        expect(refusalOf({ authorization: [{ role: 'staff', grants: [{ on: 'records/tiers', actions: [{ [action]: action === 'delete' ? { fields: { kind: 'all' } } : { fields: { kind: 'all' } } }] }] }] }))
            .toContain(`Role 'staff' holds '${action}' on 'records/tiers', whose records only a restore of the tenant's data file writes`);
        expect(refusalOf({ authorization: [{ role: 'owner', grants: [{ on: 'records/tiers', actions: [{ [action]: action === 'delete' ? { fields: { kind: 'all' } } : { fields: { kind: 'all' } } }] }] }] }))
            .toContain(`Role 'owner' holds '${action}' on 'records/tiers'`);
    });

    it('refuses an attenuated `update`, which writes as surely as a bare one', () => {
        expect(refusalOf({ authorization: [{ role: 'staff', grants: [{ on: 'records/tiers', actions: [{ update: { fields: { kind: 'only', only: [{ field: 'cap' }] } } }] }] }] }))
            .toContain('holds \'update\' on \'records/tiers\'');
    });

    it('CONTROL: the same `update` on an entity its grants write publishes', () => {
        expect(() => ContractParser.parse(document({
            entity: { records: { writer: 'grants' } },
            authorization: [{ role: 'staff', grants: [{ on: 'records/tiers', actions: [{ update: { fields: { kind: 'all' } } }] }] }],
        }))).not.toThrow();
    });

    it('refuses a field the state machine governs, which a restore would move without its transition', () => {
        expect(refusalOf({
            fields: [{ name: 'stage', type: 'enum', options: ['a', 'b'], default: 'a', transitions: [{ name: 'a->b' }] }],
        })).toContain('its field \'stage\' declares transitions');
    });

    it('refuses a field with a binding, which a restore has no actor to bind', () => {
        expect(refusalOf({ fields: [{ name: 'set_by', type: 'string', binding: { kind: 'bind', from: 'actor.user_name' } }] }))
            .toContain('its field \'set_by\' declares a binding');
    });

    it('refuses a `strategy: write` computed field, which would write over the file\'s value', () => {
        expect(refusalOf({ fields: [{ name: 'doubled', type: 'number', compute: { expression: 'cap * 2', strategy: 'write' } }] }))
            .toContain('its field \'doubled\' is a `strategy: write` computed field');
    });

    it('refuses a `confirm` check, which nobody answers when a deploy restores the file, and admits a `deny`', () => {
        expect(refusalOf({ entity: { checks: [{ name: 'cap_drop', on: [{ kind: 'verb', verb: 'update' }], expression: 'cap < 1', approved_by: 'actor', message: 'cap_drop' }] } }))
            .toContain('its check \'cap_drop\' asks a human');
        expect(() => ContractParser.parse(document({ entity: { checks: [{ name: 'cap_floor', on: [{ kind: 'verb', verb: 'update' }], expression: 'cap < 1', message: 'cap_floor' }] } })))
            .not.toThrow();
    });

    it('refuses it beside `records.sync`, and on `users`', () => {
        const refusals = recordWriterViolations({
            entities: [{ name: 'users', records: { writer: 'data_file', sync: { key: 'code', source: 'https://x.example/' } }, fields: [] }],
        });
        expect(refusals.join()).toContain('\'users\' holds the people who sign in');
        expect(refusals.join()).toContain('states records.sync, which only an entity of records.writer: sync states');
        expect(refusalOf({ entity: { records: { writer: 'data_file', sync: { key: 'code', source: 'https://x.example/' } } } }))
            .toContain('states records.sync, which only an entity of records.writer: sync states');
    });

    it('a stored contract is refused exactly as the same document is', () => {
        const parsed = ContractParser.parse(document({
            authorization: [{ role: 'staff', grants: [{ on: 'records/tiers', actions: [{ update: { fields: { kind: 'all' } } }] }] }],
        }), { effectiveContractRules: 'deferred' });
        const stored = {
            ...parsed,
            entities: parsed.entities.map((entity) => ({ ...entity, fields: entity.fields.map((field) => ({ ...field, field_type: field.type })) })),
        } as unknown as StoredContractSource;
        expect(recordWriterViolations(storedContractShapeOf(stored)))
            .toEqual([expect.stringContaining('holds \'update\' on \'records/tiers\', whose records only a restore of the tenant\'s data file writes')]);
    });
});
