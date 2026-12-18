// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Importer rejection tests (T036, SpecKit 010 / ADR-0087).
 *
 * The contract parser's `llm` schema must:
 *   - Accept the new `services[]` shape with at least one service.
 *   - Reject duplicate `name` within `services[]` (FR-A03).
 *   - Reject empty / missing `services[]` (FR-A02 — at least one is required).
 *   - Reject the legacy scalar `provider` / `model` keys (strict object).
 */

import { ContractParser } from '@zarel-ai/contract-model/authoring';

function yamlForLlm(llmYaml: string): string {
    // Minimal contract that parses cleanly when llm is removed; we only care
    // about whether `llm` is accepted/rejected.
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-x',
        'roles:',
        '  - name: admin',
        'entities: []',
        'llm:',
        ...llmYaml.split('\n').map((l) => '  ' + l),
    ].join('\n');
}

describe('llm.services importer rejections (FR-A02 / FR-A03)', () => {
    it('accepts a valid services[] with one entry', () => {
        const yaml = yamlForLlm([
            'services:',
            '  - name: primary',
            '    provider: gemini',
            '    model: gemini-3.5-flash-lite',
            '    priority: 10',
        ].join('\n'));
        const parsed = ContractParser.parse(yaml);
        expect(parsed?.llm?.services?.length).toBe(1);
        expect(parsed?.llm?.services?.[0]?.name).toBe('primary');
    });

    it('rejects an empty services[]', () => {
        const yaml = yamlForLlm([
            'services: []',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('rejects duplicate service names (FR-A03)', () => {
        const yaml = yamlForLlm([
            'services:',
            '  - name: same',
            '    provider: gemini',
            '    model: m',
            '    priority: 10',
            '  - name: same',
            '    provider: anthropic',
            '    model: m',
            '    priority: 20',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow(/duplicate service name/i);
    });

    it('rejects legacy scalar `provider` at llm level', () => {
        const yaml = yamlForLlm([
            'provider: gemini',
            'services:',
            '  - name: primary',
            '    provider: gemini',
            '    model: m',
            '    priority: 10',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('rejects legacy scalar `model` at llm level', () => {
        const yaml = yamlForLlm([
            'model: m',
            'services:',
            '  - name: primary',
            '    provider: gemini',
            '    model: m',
            '    priority: 10',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('rejects invalid `name` patterns', () => {
        const yaml = yamlForLlm([
            'services:',
            '  - name: "Bad-NAME"',
            '    provider: gemini',
            '    model: m',
            '    priority: 10',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('rejects a provider that is no slug; which slugs exist is the installed registry\'s, judged at publish', () => {
        const yaml = yamlForLlm([
            'services:',
            '  - name: x',
            '    provider: not_a_real_provider',
            '    model: m',
            '    priority: 10',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).toThrow();
    });

    it('admits any provider slug: the language names no vendor', () => {
        const yaml = yamlForLlm([
            'services:',
            '  - name: x',
            '    provider: some-provider',
            '    model: m',
            '    priority: 10',
        ].join('\n'));
        expect(() => ContractParser.parse(yaml)).not.toThrow();
    });
});
