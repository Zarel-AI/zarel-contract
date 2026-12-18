// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-015, publish half: an entity a capability contributes and declares `records.writer: capability` is written by
 * that capability alone, so a tenant grant of anything but `read` and `list` on it is refused at publish, to any role.
 * Judged over the stored shape, which is the only one holding a contribution beside the tenant's grants. Only a
 * capability's declaration states that writer.
 */
import { buildAuthorizationConfig, type AuthorizationGrant } from '../src/domain/types/authorization';
import { recordWriterViolations } from '../src/parser/contract-validator-record-writer';
import { storedContractShapeOf, type StoredContractShape, type StoredContractSource } from '../src/parser/contract-validator-stored';

const LEDGER = 'ledger_rows';

const contributed = (writer: 'capability' | 'grants'): Record<string, unknown> => ({
    name: LEDGER, producer: 'capability', i18n: {}, is_active: true, fields: [], policies: [], ...(writer === 'capability' ? { records: { writer } } : {}),
});
const tenantOwn = { name: 'orders', producer: 'tenant', i18n: {}, is_active: true, fields: [], policies: [] };

const grant = (role: string, name: string, action: string): AuthorizationGrant =>
    ({ role, onPath: `records/${name}`, kind: 'records', name, action } as AuthorizationGrant);

const stored = (ledger: Record<string, unknown>, grants: AuthorizationGrant[], own: Record<string, unknown> = tenantOwn): StoredContractShape => storedContractShapeOf({
    entities: [ledger, own],
    roles: [],
    authorization: buildAuthorizationConfig(grants),
} as unknown as StoredContractSource);

describe('an entity a capability writes takes only a read grant from the tenant', () => {
    it.each(['create', 'update', 'delete', 'sync', 'assign_owner', 'approve'])('refuses a tenant\'s `%s` grant on it', (action) => {
        expect(recordWriterViolations(stored(contributed('capability'), [grant('clerk', LEDGER, action)])))
            .toEqual([expect.stringContaining(`Role 'clerk' holds '${action}' on 'records/${LEDGER}'`)]);
    });

    it('CONTROL: a tenant\'s read grant on it, and its write grants on its own entities, publish', () => {
        expect(recordWriterViolations(stored(contributed('capability'), [
            grant('clerk', LEDGER, 'read'),
            grant('clerk', LEDGER, 'list'),
            grant('clerk', 'orders', 'update'),
        ]))).toEqual([]);
    });

    it('CONTROL: the same write grant on a contributed entity its grants write publishes', () => {
        expect(recordWriterViolations(stored(contributed('grants'), [grant('clerk', LEDGER, 'update')]))).toEqual([]);
    });

    it('refuses the capability writer on a declaration the tenant produced', () => {
        expect(recordWriterViolations(stored(contributed('grants'), [], { ...tenantOwn, records: { writer: 'capability' } })))
            .toEqual([expect.stringContaining('Entity \'orders\' declares records.writer: capability: only the capability that contributes an entity states that writer')]);
    });

    it('carries `producer` and `records` through the stored shape, or no writer is judged', () => {
        const shape = stored(contributed('capability'), []);
        expect(shape.entities.find((e) => e.name === LEDGER)).toEqual(expect.objectContaining({ producer: 'capability', records: { writer: 'capability' } }));
    });
});
