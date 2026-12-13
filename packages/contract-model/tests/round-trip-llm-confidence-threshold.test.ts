// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Round-trip test for `llm.confidence_threshold` at BOTH declaration levels.
 *
 * The field is the tenant-declared floor a compiled intent's self-reported score
 * must clear. It is declared twice — globally on `llm`, and per entry in
 * `llm.services[]` — mirroring `temperature` / `max_tokens`, whose precedence it
 * joins (`per-service → global → adapter default`, FR-A01b).
 *
 * Byte-stability is the property that matters here, not merely "it parses": the
 * contract is the source of truth for this value, so a key that survives parse
 * but is dropped on export would silently return every tenant to the platform
 * default on the next republish.
 */

import { ContractParser, EntitySerializer } from '@zarel-ai/contract-model/authoring';
import type { EntityWithDetails, AgentSurfaceConfig } from '@zarel-ai/contract-model/authoring';

function buildYaml(llmBlock: string[]): string {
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
        ...llmBlock,
        'treatment:',
        '  instructions: [r]',
    ].join('\n');
}

const BOTH_LEVELS = buildYaml([
    'llm:',
    '  confidence_threshold: 0.85',
    '  services:',
    '    - name: primary',
    '      provider: gemini',
    '      model: gemini-3.5-flash-lite',
    '      priority: 10',
    '    - name: careful',
    '      provider: anthropic',
    '      model: claude-opus-5',
    '      priority: 20',
    '      confidence_threshold: 0.95',
]);

const ENTITY = {
    name: 'order',
    fields: [{ name: 'id', field_type: 'string', is_required: false }],
    policies: [],
} as unknown as EntityWithDetails;

function reserialize(yaml: string): string {
    const parsed = ContractParser.parse(yaml);
    const agentSurface = { llm: parsed.llm } as unknown as AgentSurfaceConfig;
    return EntitySerializer.toYAML(
        ENTITY,
        { name: 'test-tenant-a', version: '1.0' },
        undefined,
        agentSurface,
        undefined,
        parsed.roles ?? [],
    );
}

describe('llm.confidence_threshold round-trip (both levels)', () => {
    it('parses the global and the per-service declaration', () => {
        const parsed = ContractParser.parse(BOTH_LEVELS);
        expect(parsed.llm?.confidence_threshold).toBe(0.85);
        const services = parsed.llm?.services ?? [];
        expect(services.find((s) => s.name === 'careful')?.confidence_threshold).toBe(0.95);
        // Absence is the fall-through mechanism, so it must stay ABSENT rather
        // than being materialised as the global value at parse time — resolution
        // happens per call, not per parse.
        expect(services.find((s) => s.name === 'primary')?.confidence_threshold).toBeUndefined();
    });

    it('survives parse → export → parse with both levels intact', () => {
        const reparsed = ContractParser.parse(reserialize(BOTH_LEVELS));
        expect(reparsed.llm?.confidence_threshold).toBe(0.85);
        const services = reparsed.llm?.services ?? [];
        expect(services.find((s) => s.name === 'careful')?.confidence_threshold).toBe(0.95);
        expect(services.find((s) => s.name === 'primary')?.confidence_threshold).toBeUndefined();
    });

    it('is byte-stable across a second export', () => {
        // The first export canonicalises; the second must change nothing. Comparing
        // export(1) to export(2) rather than to the authored fixture is what makes
        // this assert stability instead of asserting the authoring style.
        const once = reserialize(BOTH_LEVELS);
        const twice = reserialize(once);
        expect(twice).toBe(once);
        expect(once).toContain('confidence_threshold: 0.85');
        expect(once).toContain('confidence_threshold: 0.95');
    });

    it('a contract declaring neither level holds the declared default at the root, and none on a service', () => {
        // The root default is a declared, writable value (0.7); a service's own key stays an inheritance
        // of it, so absence is never filled in there.
        const silent = buildYaml([
            'llm:',
            '  services:',
            '    - name: primary',
            '      provider: gemini',
            '      model: gemini-3.5-flash-lite',
            '      priority: 10',
        ]);
        const exported = reserialize(silent);
        expect(ContractParser.parse(exported).llm?.confidence_threshold).toBe(0.7);
        expect(ContractParser.parse(exported).llm?.services?.[0]?.confidence_threshold).toBeUndefined();
        expect(reserialize(exported)).toBe(exported);
    });

    it('rejects a value outside [0,1] at either level', () => {
        expect(() => ContractParser.parse(buildYaml([
            'llm:',
            '  confidence_threshold: 1.5',
            '  services:',
            '    - name: primary',
            '      provider: gemini',
            '      model: gemini-3.5-flash-lite',
            '      priority: 10',
        ]))).toThrow();

        expect(() => ContractParser.parse(buildYaml([
            'llm:',
            '  services:',
            '    - name: primary',
            '      provider: gemini',
            '      model: gemini-3.5-flash-lite',
            '      priority: 10',
            '      confidence_threshold: -0.1',
        ]))).toThrow();
    });

    it('accepts 0 — "never refuse on confidence" is a legitimate declaration', () => {
        // Deliberately NOT clamped: unlike the hard-refusal tier (ADR-0107, whose
        // ceiling exists so a tenant cannot make it fail open), this floor is not
        // a regulatory boundary. A tenant is allowed to say it explicitly.
        const parsed = ContractParser.parse(buildYaml([
            'llm:',
            '  confidence_threshold: 0',
            '  services:',
            '    - name: primary',
            '      provider: gemini',
            '      model: gemini-3.5-flash-lite',
            '      priority: 10',
        ]));
        expect(parsed.llm?.confidence_threshold).toBe(0);
    });
});
