// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Spec 20261209-183323 T050 — `llm.services[].caps` round-trips byte-stable through the parser and the serializer.
 *
 * The contract is the source of truth for an owner's cap: a cap that survives a parse but is dropped on export would
 * lift the owner's bound on the next republish, and one filled in on export would cap every silent service. The
 * database side is `every-contract-column`.
 */

import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails, AgentSurfaceConfig } from '@zarel-ai/contract-model/authoring';

function buildYaml(services: string[]): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-a',
        'roles:',
        '  - name: customer',
        'entities:',
        '  - name: order',
        '    fields:',
        '      - name: id',
        '        type: string',
        'llm:',
        '  services:',
        ...services,
        'treatment:',
        '  instructions: [r]',
    ].join('\n');
}

const CAPPED = buildYaml([
    '    - name: primary',
    '      provider: gemini',
    '      model: gemini-3.5-flash-lite',
    '      priority: 10',
    '      caps:',
    '        - { measure: tokens, window: day, max: 1000 }',
    '        - { measure: tokens, window: month, max: 20000 }',
    '    - name: backup',
    '      provider: anthropic',
    '      model: claude-sonnet-5-5',
    '      priority: 20',
]);

const ENTITY = {
    name: 'order',
    fields: [{ name: 'id', field_type: 'string', is_required: false }],
    policies: [],
} as unknown as EntityWithDetails;

function reserialize(yaml: string): string {
    const parsed = ContractParser.parse(yaml);
    const agentSurface = { llm: parsed.llm } as unknown as AgentSurfaceConfig;
    return EntitySerializer.toYAML(ENTITY, { name: 'test-tenant-a', version: '1.0' }, undefined, agentSurface, undefined, parsed.roles ?? []);
}

const capsOf = (yaml: string, service: string): unknown => ContractParser.parse(yaml).llm?.services?.find((s) => s.name === service)?.caps;

describe('llm.services[].caps round-trip (spec 20261209-183323)', () => {
    it('survives parse → export → parse, on the service that declares it and on no other', () => {
        const exported = reserialize(CAPPED);
        expect(capsOf(exported, 'primary')).toEqual([
            { measure: 'tokens', window: 'day', max: 1000 },
            { measure: 'tokens', window: 'month', max: 20000 },
        ]);
        expect(capsOf(exported, 'backup')).toBeUndefined();
    });

    it('is byte-stable across a second export', () => {
        const once = reserialize(CAPPED);
        expect(reserialize(once)).toBe(once);
        expect(once).toContain('caps:');
    });

    it('emits no `caps` for a contract that declares none', () => {
        const silent = buildYaml(['    - name: primary', '      provider: gemini', '      model: gemini-3.5-flash-lite', '      priority: 10']);
        expect(reserialize(silent)).not.toContain('caps');
    });
});
