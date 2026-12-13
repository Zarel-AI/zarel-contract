// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * An entity declares the order its list comes back in when the caller names none.
 *
 * Three layers, because each can fail alone and the other two stay green over it:
 *   - the SHAPE (`EntitySchema` is `.strict()`, so an undeclared key is refused outright);
 *   - the ENTITY question — can a list actually order by this field? — answered at publish over the
 *     whole contract, through the same `ContractParser.parse` a publish runs;
 *   - the ROUND TRIP: the export must emit it, or a download-and-republish writes it back as NULL.
 */

import { ContractParser } from '../src/parser/contract-parser';
import { EntitySerializer } from '../src/serializer';
import type { EntityWithDetails } from '../src/domain/types/schema';
import { EntitySchema } from '../src/parser/entity-schemas';

function contractYaml(defaultSort: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: sort_test',
        'roles:',
        '  - name: agent',
        'entities:',
        '  - name: tickets',
        '    fields:',
        '      - name: subject',
        '        type: string',
        '      - name: priority',
        '        type: number',
        '      - name: tags',
        '        type: enum[]',
        '        options: [bug, billing]',
        '      - name: shouting',
        '        type: string',
        '        compute:',
        '          expression: "subject"',
        '          strategy: read',
        '      - name: stored_label',
        '        type: string',
        '        compute:',
        '          expression: "subject"',
        '          strategy: write',
        defaultSort,
    ].join('\n');
}

const sortOf = (entries: string): string => `    default_sort: ${entries}`;

describe('entity default_sort — shape', () => {
    const parse = (default_sort: unknown): ReturnType<typeof EntitySchema.safeParse> =>
        EntitySchema.safeParse({ name: 'tickets', fields: [], default_sort });

    it('accepts the runtime list\'s own sort shape, several entries, in order', () => {
        const r = parse([{ field: 'priority', dir: 'desc' }, { field: 'created_at', dir: 'asc' }]);
        expect(r.success).toBe(true);
        expect(r.success && r.data.default_sort).toEqual([
            { field: 'priority', dir: 'desc' }, { field: 'created_at', dir: 'asc' },
        ]);
    });

    it('is optional — an entity that declares none parses without it', () => {
        const r = EntitySchema.safeParse({ name: 'tickets', fields: [] });
        expect(r.success && r.data.default_sort).toBeUndefined();
    });

    it.each([
        ['an empty list', []],
        ['a missing dir (no default is materialised)', [{ field: 'priority' }]],
        ['a dir outside asc/desc', [{ field: 'priority', dir: 'descending' }]],
        ['an unknown key on an entry', [{ field: 'priority', dir: 'asc', nulls: 'last' }]],
        ['a field named twice', [{ field: 'priority', dir: 'asc' }, { field: 'priority', dir: 'desc' }]],
        ['a bare string', 'priority'],
    ])('refuses %s', (_label, value) => {
        expect(parse(value).success).toBe(false);
    });
});

describe('entity default_sort — can a list order by it? (policy §9a)', () => {
    it('publishes a declared, stored, scalar field and the two record columns', () => {
        const parsed = ContractParser.parse(contractYaml(sortOf(
            '[{field: priority, dir: desc}, {field: stored_label, dir: asc}, {field: updated_at, dir: desc}]',
        )));
        expect(parsed.entities[0].default_sort).toEqual([
            { field: 'priority', dir: 'desc' },
            { field: 'stored_label', dir: 'asc' },
            { field: 'updated_at', dir: 'desc' },
        ]);
    });

    it('refuses a field the entity does not declare, naming what can be used instead', () => {
        expect(() => ContractParser.parse(contractYaml(sortOf('[{field: priorty, dir: desc}]'))))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/default_sort field 'priorty' does not exist on the entity.*created_at \/ updated_at/s)]) }));
    });

    it('refuses a json-backed field — its text is a JSON document, not an order of the values', () => {
        expect(() => ContractParser.parse(contractYaml(sortOf('[{field: tags, dir: asc}]'))))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/default_sort field 'tags' has type 'enum\[\]'/)]) }));
    });

    it('refuses a read-strategy computed field — the store never sees it', () => {
        expect(() => ContractParser.parse(contractYaml(sortOf('[{field: shouting, dir: asc}]'))))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/default_sort field 'shouting' is a read-strategy computed field/)]) }));
    });
});

describe('entity default_sort — the export emits it (policy §9b round trip)', () => {
    const entity = (default_sort?: EntityWithDetails['default_sort']): EntityWithDetails => ({
        name: 'tickets',
        fields: [{ name: 'priority', field_type: 'number', is_required: false, position: 0 }],
        policies: [],
        ...(default_sort ? { default_sort } : {}),
    }) as unknown as EntityWithDetails;

    it('a stored default_sort survives export → parse unchanged', () => {
        const declared = [{ field: 'priority', dir: 'desc' as const }, { field: 'created_at', dir: 'asc' as const }];
        const yaml = EntitySerializer.toYAML(entity(declared), { name: 'sort_test' });
        expect(ContractParser.parse(yaml).entities[0].default_sort).toEqual(declared);
    });

    it('an entity with none exports none', () => {
        const yaml = EntitySerializer.toYAML(entity(), { name: 'sort_test' });
        expect(yaml).not.toMatch(/default_sort/);
    });
});
