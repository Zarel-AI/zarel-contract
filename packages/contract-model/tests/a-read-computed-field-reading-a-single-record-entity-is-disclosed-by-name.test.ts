// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * FR-010, T049: a read-strategy computed field that reads a single-record entity by its name reaches that entity as a
 * reference reaches its target, so the disclosure rule (`authorization` §3) holds it the same way: a reader of the
 * holder that may not read the entity whole must have the field named in its grant's `fields`. One mechanism, never a
 * second permission path.
 */

import { computedFieldDisclosureViolations, type DisclosureShape } from '../src/parser/contract-validator-computed-disclosure';

const shape = (readerGrant: Record<string, unknown>, policyRead: boolean): DisclosureShape => ({
    entities: [
        { name: 'credit_policy', records: { single: true }, fields: [{ name: 'approval_ratio', type: 'number' }] },
        {
            name: 'limit_requests',
            fields: [
                { name: 'requested_amount', type: 'number' },
                { name: 'within_policy', type: 'boolean', compute: { expression: 'requested_amount <= credit_policy.approval_ratio', strategy: 'read' } },
            ],
        },
    ],
    authorization: [{
        role: 'customer',
        grants: [
            { on: 'records/limit_requests', actions: [{ read: readerGrant }] },
            ...(policyRead ? [{ on: 'records/credit_policy', actions: [{ read: {} }] }] : []),
        ],
    }],
} as unknown as DisclosureShape);

describe('a read-strategy field reading a single-record entity by its name', () => {
    it('is refused to a reader that may not read the entity whole, naming the field and the role', () => {
        expect(computedFieldDisclosureViolations(shape({}, false)).join('\n'))
            .toMatch(/computed field 'within_policy' \(strategy: read\) reads 'credit_policy', which role 'customer' may not read whole/);
    });

    it('publishes once the reader\'s grant names the field', () => {
        expect(computedFieldDisclosureViolations(shape({ fields: { kind: 'only', only: [{ field: 'within_policy' }] } }, false))).toEqual([]);
    });

    it('CONTROL: publishes for a reader that reads the entity whole', () => {
        expect(computedFieldDisclosureViolations(shape({}, true))).toEqual([]);
    });

    it('CONTROL: an entity that is not single is no root, so it reaches nothing here', () => {
        const notSingle = shape({}, false);
        const entities = notSingle.entities.map((e) => (e.name === 'credit_policy' ? { ...e, records: null } : e));
        expect(computedFieldDisclosureViolations({ ...notSingle, entities })).toEqual([]);
    });
});
