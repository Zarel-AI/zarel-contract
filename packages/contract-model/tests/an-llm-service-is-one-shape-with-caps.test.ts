// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Spec 20261209-183323 — an `llm` service is one shape again: every service names a provider and a model (the
 * installation-included arm is gone, so `uses:` is refused), and it may declare what it spends per UTC
 * day or month (`caps`), which a product limit clamps in `serviceCapOf`, the one place a service's cap is decided.
 */
import { ContractParser } from '@zarel-ai/contract-model/authoring';
import { serviceCapOf } from '@zarel-ai/contract-model/parser/quota-resolution.js';

function yamlForLlm(servicesYaml: string[]): string {
    return [
        'spec_version: "1.0"',
        'metadata:',
        '  name: test-tenant-x',
        'roles:',
        '  - name: admin',
        'entities: []',
        'llm:',
        '  services:',
        ...servicesYaml.map((l) => '    ' + l),
    ].join('\n');
}

const OWN = ['- name: own-one', '  provider: gemini', '  model: gemini-3.5-flash-lite', '  priority: 20'];
const capsOf = (...items: string[]): string[] => ['  caps:', ...items.map((item) => `    - ${item}`)];

describe('llm.services[] is one shape (spec 20261209-183323)', () => {
    it('a service that names its provider and model parses (the control row)', () => {
        expect(ContractParser.parse(yamlForLlm(OWN))?.llm?.services?.[0]).toEqual({
            name: 'own-one', provider: 'gemini', model: 'gemini-3.5-flash-lite', priority: 20, temperature: 0.1, max_tokens: 4096,
        });
    });

    it('refuses the included arm, which named no provider or model', () => {
        expect(() => ContractParser.parse(yamlForLlm(['- name: included', '  uses: included', '  priority: 10']))).toThrow();
    });

    it('refuses `uses` beside a provider and a model too: the key is gone', () => {
        expect(() => ContractParser.parse(yamlForLlm([...OWN, '  uses: own']))).toThrow();
    });
});

describe('llm.services[].caps', () => {
    it('accepts a day cap and a month cap', () => {
        const parsed = ContractParser.parse(yamlForLlm([...OWN, ...capsOf('{ measure: tokens, window: day, max: 1000 }', '{ measure: tokens, window: month, max: 20000 }')]));
        expect(parsed?.llm?.services?.[0]?.caps).toEqual([
            { measure: 'tokens', window: 'day', max: 1000 },
            { measure: 'tokens', window: 'month', max: 20000 },
        ]);
    });

    it.each([
        ['two caps on one window', capsOf('{ measure: tokens, window: day, max: 1 }', '{ measure: tokens, window: day, max: 2 }')],
        ['a zero cap', capsOf('{ measure: tokens, window: day, max: 0 }')],
        ['a fractional cap', capsOf('{ measure: tokens, window: day, max: 1.5 }')],
        ['a session window, which no product limit has', capsOf('{ measure: tokens, window: session, max: 10 }')],
        ['turns, which a moved turn spends on two services', capsOf('{ measure: turns, window: day, max: 10 }')],
        ['a scope: a service cap is tenant-wide', capsOf('{ measure: tokens, scope: user, window: day, max: 10 }')],
        ['an empty list', ['  caps: []']],
    ])('refuses %s', (_name, caps) => {
        expect(() => ContractParser.parse(yamlForLlm([...OWN, ...caps]))).toThrow();
    });
});

describe('serviceCapOf: the owner\'s cap, clamped by the product\'s limit', () => {
    const service = (caps?: Array<{ window: 'day' | 'month'; max: number }>): { name: string; model: string; caps?: Array<{ window: 'day' | 'month'; max: number }> } => ({ name: 'trial', model: 'm1', ...(caps === undefined ? {} : { caps }) });

    it('no cap and no limit: uncapped', () => {
        expect(serviceCapOf(service(), 'day', undefined)).toEqual({ applied: undefined });
    });

    it('a limit alone applies whole, and says it did', () => {
        expect(serviceCapOf(service(), 'day', { model: 'm1', day: 500 })).toEqual({
            applied: 500, clamp: { service: 'trial', window: 'day', declared: null, ceiling: 500, applied: 500 },
        });
    });

    it('a limit on the other window leaves this one uncapped', () => {
        expect(serviceCapOf(service(), 'month', { model: 'm1', day: 500 })).toEqual({ applied: undefined });
    });

    it('a cap alone stands', () => {
        expect(serviceCapOf(service([{ window: 'day', max: 300 }]), 'day', undefined)).toEqual({ applied: 300 });
    });

    it('a cap above the limit is lowered to it: the owner cannot raise the product\'s limit', () => {
        expect(serviceCapOf(service([{ window: 'day', max: 900 }]), 'day', { model: 'm1', day: 500 })).toEqual({
            applied: 500, clamp: { service: 'trial', window: 'day', declared: 900, ceiling: 500, applied: 500 },
        });
    });

    it('a cap under the limit stands', () => {
        expect(serviceCapOf(service([{ window: 'day', max: 200 }]), 'day', { model: 'm1', day: 500 })).toEqual({ applied: 200 });
    });

    it('a limit set for another model reads zero, whatever the owner declares (D7)', () => {
        expect(serviceCapOf(service([{ window: 'day', max: 900 }]), 'day', { model: 'm0', day: 500 }).applied).toBe(0);
        expect(serviceCapOf(service(), 'month', { model: 'm0' }).applied).toBe(0);
    });
});
