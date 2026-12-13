// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Round-trip test for the entity `name` in the authorization block
 * (T087, SpecKit 010 / FR-F01; re-expressed for ADR-0136 role-centric).
 *
 * SpecKit 010 renamed the plane-split `authorization.runtime.entities[].entity`
 * → `name`; ADR-0136 then dissolved the per-entity object entirely — the entity
 * name now lives in the `records/<name>` on-path, never in an `entity`/`name`
 * key. This test imports a role-centric fixture, parses, re-serializes, and
 * re-parses to assert the name survives the round-trip carried by the on-path
 * (and that no legacy `entity:` key is ever re-emitted).
 */

import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails, AuthorizationConfig } from '@zarel-ai/contract-model/authoring';
import { iterateGrants } from '@zarel-ai/contract-model/authoring/schemas';

const yaml = [
    'spec_version: "1.0"',
    'metadata:',
    '  name: rename_test',
    'roles:',
    '  - name: admin',
    'entities:',
    '  - name: orders',
    '    fields:',
    '      - name: id',
    '        type: string',
    'authorization:',
    '  - role: admin',
    '    grants:',
    '      - on: records/orders',
    '        actions:',
    '          - read: { fields: { kind: all } }',
].join('\n');

describe('Renamed authorization keys round-trip (T087, FR-F01)', () => {
    it('parses the entity name in the `records/<name>` on-path', () => {
        const parsed = ContractParser.parse(yaml);
        const grants = [...iterateGrants(parsed.authorization ?? [])];
        expect(grants.map((g) => g.onPath)).toContain('records/orders');
        expect(grants.filter((g) => g.role === 'admin' && g.onPath === 'records/orders').map((g) => g.action))
            .toEqual(['read']);
    });

    it('survives parse → serialize → parse with the name in the on-path (never a legacy `entity:` key)', () => {
        const parsed = ContractParser.parse(yaml);
        const entity = {
            name: 'orders',
            fields: [{ name: 'id', field_type: 'string', is_required: false }],
            policies: [],
        } as unknown as EntityWithDetails;
        const out = EntitySerializer.toYAML(
            entity,
            undefined,
            undefined,
            undefined,
            undefined,
            parsed.roles ?? [],
            undefined,
            parsed.authorization as AuthorizationConfig,
        );
        // Must serialize the name into the on-path, never as a legacy `entity:` key.
        expect(out).toMatch(/on: records\/orders/);
        expect(out).not.toMatch(/-\s+entity:\s+orders/);
        const reparsed = ContractParser.parse(out);
        expect([...iterateGrants(reparsed.authorization ?? [])]
            .filter((g) => g.role === 'admin' && g.onPath === 'records/orders')
            .map((g) => g.action)).toEqual(['read']);
    });
});
