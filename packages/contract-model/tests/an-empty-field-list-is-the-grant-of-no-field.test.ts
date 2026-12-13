// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `fields: []` is the grant of NO field (authorization §4); no `fields` selector now can say so, and the projection leaves it out.
 *
 * `buildAuthorizationConfig` elided an empty list as a default, so a stored `update: { fields: [] }`
 * read back as a bare `update` — every field. Every writer that saves the projection back (the
 * dashboard's PATCH of a sibling action, a revoke's PUT of the rest, an export republished) then
 * stored the wider grant. Absent stays every field: an unrestricted grant publishes no list.
 */
import type { AuthorizationGrant } from '../src/domain/types/authorization';
import { buildAuthorizationConfig, iterateGrants } from '../src/domain/types/authorization';
import { AuthorizationSchema } from '../src/parser/authorization-schemas';

const grant = (fields: AuthorizationGrant['fields'] | null): AuthorizationGrant =>
    ({ role: 'clerk', onPath: 'records/orders', kind: 'records', name: 'orders', action: 'update', fields: fields as AuthorizationGrant['fields'] });

describe('an empty field list is the grant of no field', () => {
    it('is left out of the export, never written as `{ kind: all }`: it grants nothing and no `fields` selector can say so', () => {
        expect(buildAuthorizationConfig([grant([])])).toEqual([{ role: 'clerk', grants: [] }]);
        // Beside a listed grant it leaves only that one: the export republishes, and republishing must not widen or fail.
        expect(buildAuthorizationConfig([grant([]), { ...grant(['status']), action: 'read' }])).toEqual([
            { role: 'clerk', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'only', only: [{ field: 'status' }] } } }] }] },
        ]);
    });

    it('is no grant a document can write: an `only` names at least one field, and `none` is no kind of `fields`', () => {
        for (const fields of [{ kind: 'only', only: [] }, { kind: 'none' }]) {
            expect(AuthorizationSchema.safeParse([{ role: 'clerk', grants: [{ on: 'records/orders', actions: [{ update: { fields } }] }] }]).success).toBe(false);
        }
    });

    it('an absent or a NULL list is every field, and stays the bare action', () => {
        for (const fields of [undefined, null]) {
            expect(buildAuthorizationConfig([grant(fields)])).toEqual([
                { role: 'clerk', grants: [{ on: 'records/orders', actions: [{ update: { fields: { kind: 'all' } } }] }] },
            ]);
        }
    });

    it('round-trips a listed grant through the parser and back to the same grant', () => {
        const config = buildAuthorizationConfig([grant(['total']), { ...grant(['status']), action: 'read' }]);
        const parsed = AuthorizationSchema.parse(config);
        expect([...iterateGrants(parsed)].map((g) => [g.action, g.fields])).toEqual([['read', ['status']], ['update', ['total']]]);
    });
});
