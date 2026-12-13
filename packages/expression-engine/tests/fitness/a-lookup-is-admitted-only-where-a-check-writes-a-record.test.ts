// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-1 — a lookup (`<reference>.<entity>@<back>.fn(...)`, rooted at a reference of the WRITTEN
 * record) is admitted at an entity check's `expression` and `details` and at no other expression
 * location. Asked of the site table's own rows, not of a list restated here: every located expression
 * of every site is walked, and its profile's placement must be `lookup` exactly for those two.
 */

import { EXPRESSION_SITE_TABLE, type ContractDocument } from '../../src/expression-site-table';

const CONTRACT = {
    entities: [{
        name: 'appointments',
        fields: [
            { name: 'slot', constraints: { unique: true, unique_where: 'status == 1' } },
            { name: 'status', compute: { expression: 'status' }, binding: { assert: 'value > 0' } },
        ],
        checks: [
            { name: 'guard', on: [{ kind: 'verb', verb: 'create' }, { kind: 'verb', verb: 'update' }], expression: 'a > 1', details: [{ label: 'why', expression: 'a' }] },
            { name: 'cap', on: [{ kind: 'verb', verb: 'create' }], limit: { over: 'p', aggregate: 'count()', where: 'a > 1', window: 'P1D', max: 'b' }, details: [{ label: 'd', expression: 'a' }] },
            { name: 'excl', on: [{ kind: 'verb', verb: 'create' }], exclusive: { over: 'p', from: 'a', to: 'b', where: 'a > 1' } },
        ],
    }],
} as unknown as ContractDocument;

describe('where a lookup is admitted', () => {
    const located = EXPRESSION_SITE_TABLE.flatMap(row => row.locate(CONTRACT).map(l => ({ row: row.site, ...l })));

    it('the census reaches every check location', () => {
        expect(located.filter(l => l.row === 'checks').map(l => l.where).sort()).toEqual([
            'Check \'appointments.cap\' detail \'d\' on \'appointments\'',
            'Check \'appointments.cap\' limit max on \'appointments\'',
            'Check \'appointments.cap\' limit where on \'appointments\'',
            'Check \'appointments.excl\' exclusive where on \'appointments\'',
            'Check \'appointments.guard\' detail \'why\' on \'appointments\'',
            'Check \'appointments.guard\' on \'appointments\'',
            'Field \'slot\' unique where on \'appointments\'',
        ]);
    });

    it('admits a lookup at a check\'s expression and details, and nowhere else', () => {
        const admitting = located.filter(l => l.profile.reverseAggregation === 'lookup').map(l => l.where).sort();
        expect(admitting).toEqual([
            'Check \'appointments.guard\' detail \'why\' on \'appointments\'',
            'Check \'appointments.guard\' on \'appointments\'',
        ]);
    });
});
