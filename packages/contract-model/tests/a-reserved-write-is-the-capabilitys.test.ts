// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-015, publish half: a contributed entity whose bundle grants a write reserves it to the roles
 * it grants it to, and a tenant grant of `create`, `update` or `delete` on it is refused at publish. Judged
 * over the stored shape, which is the only one holding a contribution beside the tenant's grants.
 */
import { buildAuthorizationConfig, type AuthorizationGrant } from '../src/domain/types/authorization';
import { reservedWritersOf, reservedWriteViolations, type ReservableEntity } from '../src/parser/contract-validator-reserved-writes';
import { storedContractShapeOf, type StoredContractShape, type StoredContractSource } from '../src/parser/contract-validator-stored';

const LEDGER = 'ledger_rows';

/** A stored entity as the validator reads it: the reservable part, plus what the stored shape carries beside it. */
interface StoredEntity extends ReservableEntity {
    readonly name: string;
    readonly i18n: Record<string, never>;
    readonly is_active: boolean;
    readonly fields: readonly never[];
}

const contributed = (policies: ReadonlyArray<{ role: string; action: string }>): StoredEntity => ({
    name: LEDGER, is_system: true, i18n: {}, is_active: true, fields: [], policies,
});
const tenantOwn: StoredEntity = { name: 'orders', is_system: false, i18n: {}, is_active: true, fields: [], policies: [{ role: 'clerk', action: 'update' }] };

const grant = (role: string, name: string, action: string): AuthorizationGrant =>
    ({ role, onPath: `records/${name}`, kind: 'records', name, action } as AuthorizationGrant);

const stored = (ledgerPolicies: ReadonlyArray<{ role: string; action: string }>, grants: AuthorizationGrant[]): StoredContractShape => storedContractShapeOf({
    entities: [contributed(ledgerPolicies), tenantOwn],
    roles: [],
    authorization: buildAuthorizationConfig(grants),
} as unknown as StoredContractSource);

const WRITER = [{ role: 'ledger_writer', action: 'create' }, { role: 'ledger_writer', action: 'read' }, { role: 'ledger_writer', action: 'update' }];

describe('a write a capability reserves is the capability\'s', () => {
    it('a contributed entity\'s write grants are the roles its writes are reserved to', () => {
        expect(reservedWritersOf(contributed(WRITER))).toEqual(new Set(['ledger_writer']));
    });

    it('reserves nothing of an entity its bundle grants no write on, nor of a tenant\'s own', () => {
        expect(reservedWritersOf(contributed([]))).toBeUndefined();
        // A write granted a pseudo-role is open to whoever it names: it reserves nothing.
        expect(reservedWritersOf(contributed([{ role: 'owner', action: 'create' }, { role: 'public', action: 'update' }]))).toBeUndefined();
        expect(reservedWritersOf(contributed([{ role: 'ledger_writer', action: 'read' }]))).toBeUndefined();
        expect(reservedWritersOf(tenantOwn)).toBeUndefined();
    });

    it.each(['create', 'update', 'delete', 'sync', 'assign_owner'])('refuses a tenant\'s `%s` grant on a reserved entity', (action) => {
        expect(reservedWriteViolations(stored(WRITER, [grant('clerk', LEDGER, action)])))
            .toEqual([expect.stringContaining(`Role 'clerk' holds '${action}' on 'records/${LEDGER}'`)]);
    });

    it('refuses a write grant to the reserving role too, which can only add what the capability withheld', () => {
        expect(reservedWriteViolations(stored(WRITER, [grant('ledger_writer', LEDGER, 'delete')])))
            .toEqual([expect.stringContaining(`Role 'ledger_writer' holds 'delete' on 'records/${LEDGER}'`)]);
    });

    it('CONTROL: a tenant\'s read grant on it, and its write grants on its own entities, publish', () => {
        expect(reservedWriteViolations(stored(WRITER, [
            grant('clerk', LEDGER, 'read'),
            grant('clerk', LEDGER, 'list'),
            grant('clerk', 'orders', 'update'),
        ]))).toEqual([]);
    });

    it('CONTROL: the same write grant on a contributed entity that reserves nothing publishes', () => {
        expect(reservedWriteViolations(stored([], [grant('clerk', LEDGER, 'update')]))).toEqual([]);
    });

    it('carries `is_system` and the declaration\'s grants through the stored shape, or nothing is reserved', () => {
        const shape = stored(WRITER, []);
        expect(shape.entities.find((e) => e.name === LEDGER)).toEqual(expect.objectContaining({ is_system: true, policies: WRITER }));
    });
});
