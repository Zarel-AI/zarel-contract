// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Legacy shape rejection test (T088, SpecKit 010 / FR-F01; re-expressed for
 * ADR-0136 role-centric).
 *
 * SpecKit 010 renamed the plane-split `authorization.runtime.entities[].entity`
 * → `name`; ADR-0136 then removed the plane-split shape entirely — authz is
 * role-centric (`<role> → <on-path> → [statements]`), so the entity/flow name
 * lives in the `records/<name>` / `flows/instances/<name>` on-path. The legacy plane-split
 * block (with either the old `entity`/`flow` keys or the interim `name` key) is
 * therefore rejected: the schema is a closed statement shape, so the plane-split
 * objects produce a clean parse error BEFORE any DB write — no compatibility
 * shim, no warning path, no silent rename.
 */

import { ContractParser } from '@zarel-ai/contract-model/authoring';

function build(authorizationYaml: string): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: legacy_test',
        'roles:',
        '  - name: admin',
        'entities:',
        '  - name: orders',
        '    fields:',
        '      - name: id',
        '        type: string',
        ...authorizationYaml.split('\n'),
    ].join('\n');
}

describe('Legacy plane-split authorization shape rejected (T088, FR-F01)', () => {
    it('rejects the legacy plane-split authorization.runtime.entities[] block', () => {
        const yaml = build([
            'authorization:',
            '  runtime:',
            '    entities:',
            '      - entity: orders',
            '        policies:',
            '          - role: admin',
            '            action: read',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('rejects the legacy plane-split authorization.runtime.flows[] block', () => {
        const yaml = build([
            'authorization:',
            '  runtime:',
            '    flows:',
            '      - flow: order_flow',
            '        policies:',
            '          - role: admin',
            '            action: trigger',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('refuses a flow grant spelled `flows/<name>`: no alias of `flows/instances/<name>` (ADR-0139 D1)', () => {
        const yaml = build([
            'authorization:',
            '  - role: admin',
            '    grants:',
            '      - on: flows/order_flow',
            '        actions:',
            '          - trigger',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('accepts the canonical role-centric records/<name> + flows/instances/<name> on-paths', () => {
        const yaml = build([
            'authorization:',
            '  - role: admin',
            '    grants:',
            '      - on: records/orders',
            '        actions:',
            '          - read: { fields: { kind: all } }',
            '      - on: flows/instances/order_flow',
            '        actions:',
            '          - trigger: {}',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).not.toThrow();
    });
});
