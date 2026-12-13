// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0134 round-trip gate — entity-level and per-reference `display_field`
 * survive parse → serialize → parse (constitution I: contract config must
 * round-trip through YAML).
 */

import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails } from '@zarel-ai/contract-model/authoring';

const yaml = [
    'spec_version: "1.0"',
    'metadata:',
    '  name: rt_display',
    'roles:',
    '  - name: admin',
    'entities:',
    '  - name: users',
    '    display_field: name',
    '    fields:',
    '      - name: name',
    '        type: string',
    '        constraints:',
    '          unique: true',
    '      - name: email',
    '        type: string',
    '  - name: apps',
    '    fields:',
    '      - name: owner_user',
    '        type: reference',
    '        references: users',
    '      - name: approver',
    '        type: reference',
    '        references: users',
    '        display_field: email',
].join('\n');

describe('display_field round-trip (ADR-0134)', () => {
    it('parses entity-level and per-reference display_field', () => {
        const parsed = ContractParser.parse(yaml);
        const users = parsed.entities.find(e => e.name === 'users');
        const apps = parsed.entities.find(e => e.name === 'apps');
        expect(users?.display_field).toBe('name');
        const approver = apps?.fields.find(f => f.name === 'approver');
        expect(approver?.display_field).toBe('email');
        const owner = apps?.fields.find(f => f.name === 'owner_user');
        expect(owner?.display_field).toBeUndefined();
    });

    it('survives parse → serialize → parse', () => {
        const parsed = ContractParser.parse(yaml);
        const entity = {
            name: 'users',
            display_field: 'name',
            fields: [
                { name: 'name', field_type: 'string', is_required: false, constraints: { unique: true } },
                { name: 'email', field_type: 'string', is_required: false },
                { name: 'best_friend', field_type: 'reference', is_required: false, references: 'users', display_field: 'email' },
            ],
            policies: [],
        } as unknown as EntityWithDetails;
        const out = EntitySerializer.toYAML(
            entity, undefined, undefined, undefined, undefined,
            parsed.roles ?? [], undefined, undefined,
        );
        expect(out).toMatch(/display_field:\s+name/);
        expect(out).toMatch(/display_field:\s+email/);
        const reparsed = ContractParser.parse(out);
        const users = reparsed.entities.find(e => e.name === 'users');
        expect(users?.display_field).toBe('name');
        expect(users?.fields.find(f => f.name === 'best_friend')?.display_field).toBe('email');
    });
});
