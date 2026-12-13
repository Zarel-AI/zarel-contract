// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The contract's model surface. A contract declares its `persona` and ONE `instructions`
 * list; the platform owns its conversation invariants. Each key below was deleted, and a deleted
 * key is REFUSED at parse (the schemas are `.strict()`), never ignored and never aliased.
 */
import { ContractParser } from '@zarel-ai/contract-model/authoring';

const HEAD = ['spec_version: "1.0"', 'metadata:', '  name: model_surface', 'roles:', '  - name: admin'];

const LLM_OWN = [
    'llm:',
    '  services:',
    '    - name: main',
    '      priority: 0',
    '      provider: gemini',
    '      model: gemini-2.5-flash',
];

const FLOW_USING_IT = [
    'flows:', '  - name: f', '    trigger:', '      type: conversational', '      intent: classify something',
    '      confidence_threshold: 0.8', '    steps:', '      - name: s', '        capability: classify',
    '        input: {}', '        output_key: out',
];

const rows: ReadonlyArray<readonly [string, string[]]> = [
    ['treatment.base_response_rules', ['treatment:', '  base_response_rules:', '    - be brief']],
    ['treatment.response_instructions', ['treatment:', '  response_instructions:', '    - be brief']],
    ['treatment.data_integrity_rules', ['treatment:', '  data_integrity_rules:', '    - never invent']],
    ['treatment.profiles[].response_instructions', [
        'treatment:', '  profiles:', '    - name: p', '      response_instructions:', '        - be brief',
    ]],
    ['llm.temperature', [...LLM_OWN, '  temperature: 0.2']],
    ['llm.max_tokens', [...LLM_OWN, '  max_tokens: 1024']],
    ['capabilities[].config.temperature', [
        'capabilities:', '  - name: classify', '    type: llm', '    config:',
        '      prompt_template: classify it', '      temperature: 0.2', ...FLOW_USING_IT,
    ]],
    ['treatment.output.schema_ref', [
        'schemas:', '  reply:', '    fields:', '      - name: a', '        type: string',
        'treatment:', '  output:', '    schema_ref: reply',
    ]],
    ...[
        'max_user_turns_per_session', 'max_user_turns_per_day', 'max_user_tokens_per_session',
        'max_user_tokens_per_day', 'max_user_tokens_per_month', 'max_total_turns_per_day',
        'max_total_tokens_per_day', 'max_total_tokens_per_month',
    ].map((key): readonly [string, string[]] => [
        `quotas[].${key}`, ['quotas:', '  - role: admin', `    ${key}: 5`],
    ]),
];

describe('a deleted model-surface key is refused at parse', () => {
    it.each(rows)('%s', (_name, lines) => {
        expect(() => ContractParser.parse([...HEAD, ...lines].join('\n'))).toThrow();
    });

    it('control: the surviving shape parses', () => {
        const yaml = [...HEAD, 'treatment:', '  persona: A helper', '  instructions:', '    - be brief'].join('\n');
        expect(() => ContractParser.parse(yaml)).not.toThrow();
    });
});

describe('controls: each deleted-key row is otherwise a valid contract', () => {
    it('an llm capability without `temperature` parses', () => {
        const yaml = [...HEAD, 'capabilities:', '  - name: classify', '    type: llm', '    config:',
            '      prompt_template: classify it', ...FLOW_USING_IT].join('\n');
        expect(() => ContractParser.parse(yaml)).not.toThrow();
    });

    it('a declared schema and a quota with a chained-actions bound parse', () => {
        const yaml = [...HEAD, 'schemas:', '  - name: reply', '    fields:', '      - name: a',
            '        type: string', 'quotas:', '  - role: admin', '    max_chained_actions_per_turn: 2'].join('\n');
        expect(() => ContractParser.parse(yaml)).not.toThrow();
    });
});
