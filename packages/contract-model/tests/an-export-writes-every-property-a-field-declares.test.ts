// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A contract exported and published again stores what was published first. A tenant born from
 * a template is exactly that: `GET /contract/spec/export`, then a publish of the answer. The export
 * wrote each field property by hand and left out `binding`, so the born tenant enforced none.
 */
import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';

const CONTRACT = [
    'spec_version: "1.0"',
    'metadata:',
    '  name: round_trip',
    'roles:',
    '  - name: admin',
    'entities:',
    '  - name: accounts',
    '    fields:',
    '      - name: id',
    '        type: string',
    '  - name: holdings',
    '    fields:',
    '      - name: cash_account',
    '        type: reference',
    '        references: accounts',
    '        required: true',
    '        binding: { kind: immutable }',
    '      - name: owner',
    '        type: string',
    '        binding: { kind: bind, from: actor.user_name }',
    '      - name: proceeds',
    '        type: number',
    '        default: 1',
    '        binding: { kind: assert, rule: "proceeds >= 0" }',
    '      - name: status',
    '        type: enum',
    '        options: [open, closed]',
    '      - name: note',
    '        type: string',
    '        model: reference',
    '        constraints: { max_length: 20 }',
    '        config: { x: 1 }',
].join('\n');

const storedFields = (yaml: string): Record<string, unknown>[] =>
    EntitySerializer.fromYAML(yaml, 'tester')
        .flatMap((e) => e.fields.map(({ created_at: _c, updated_at: _u, ...f }) => ({ entity: e.name, ...f })));

describe('an export writes every property a field declares', () => {
    it('stores after export and publish what was stored by the first publish, bindings included', () => {
        const first = EntitySerializer.fromYAML(CONTRACT, 'tester');
        const parsed = ContractParser.parse(CONTRACT);
        const exported = EntitySerializer.toYAMLMultiple(first, { name: 'round_trip' }, undefined, undefined, undefined, parsed.roles);
        expect(storedFields(exported)).toEqual(storedFields(CONTRACT));
        const bindings = first.flatMap((e) => e.fields.map((f) => f.binding)).filter(Boolean);
        expect(bindings).toHaveLength(3);
    });
});
