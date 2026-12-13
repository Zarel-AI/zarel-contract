// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Only a flow's declared `trigger.inputs` reach a run, so an undeclared
 * `{{trigger.payload.<name>}}` is the template's own text on every run. `fintech_credit` and
 * `support_triage` both shipped one. These three refusals are held at the document door too:
 * `validateContract` lists its passes by hand, and `flowViolations` alone left them out of it.
 */
import { ContractParser } from '../src/parser/contract-parser';
import { validateTriggerPayloadReads } from '../src/parser/contract-validator-flow';
import type { FlowShape } from '../src/parser/contract-validator-flow';

function flow(trigger: Record<string, unknown>, input: Record<string, unknown>): FlowShape {
    return { entities: [], flows: [{ name: 'f', trigger, steps: [{ name: 's', capability: 'c', input }] }] } as unknown as FlowShape;
}
const conversational = (inputs?: Array<{ name: string }>): Record<string, unknown> => ({ type: 'conversational', intent: 'x', ...(inputs ? { inputs } : {}) });

describe('a conversational flow reads what it declares', () => {
    it('refuses an undeclared read, naming it', () => {
        expect(() => validateTriggerPayloadReads(flow(conversational(), { a: '{{trigger.payload.account_id}}' })))
            .toThrow(expect.objectContaining({ errors: [expect.stringContaining('\'trigger.payload.account_id\'')] }));
    });

    it('refuses the whole payload, which no input can name', () => {
        expect(() => validateTriggerPayloadReads(flow(conversational([{ name: 'a' }]), { data: '{{trigger.payload}}' })))
            .toThrow(expect.objectContaining({ errors: [expect.stringContaining('\'trigger.payload\'')] }));
    });

    it('reads inside a nested input as well', () => {
        expect(() => validateTriggerPayloadReads(flow(conversational(), { filters: { a: '{{ trigger.payload.a }}' } }))).toThrow();
    });

    it('accepts a declared read, whatever the name holds, and a path under it', () => {
        expect(() => validateTriggerPayloadReads(flow(conversational([{ name: 'a' }]), { a: '{{trigger.payload.a}}' }))).not.toThrow();
        expect(() => validateTriggerPayloadReads(flow(conversational([{ name: 'order-id' }]), { a: '{{trigger.payload.order-id}}' }))).not.toThrow();
        expect(() => validateTriggerPayloadReads(flow(conversational([{ name: 'a' }]), { a: '{{trigger.payload.a.amount}}' }))).not.toThrow();
    });

    it('reads a template written across lines', () => {
        expect(() => validateTriggerPayloadReads(flow(conversational(), { a: '{{\n  trigger.payload.a\n}}' }))).toThrow();
    });

    it('refuses a headless read, because a headless start seeds state and no payload', () => {
        expect(() => validateTriggerPayloadReads(flow({ type: 'headless' }, { a: '{{trigger.payload.a}}' })))
            .toThrow(expect.objectContaining({ errors: [expect.stringContaining('a headless run has no payload')] }));
        expect(() => validateTriggerPayloadReads(flow({ type: 'headless' }, { a: '{{state.a}}' }))).not.toThrow();
    });

    describe('at the document door', () => {
        const base = `
spec_version: "1.0"
metadata: { domain: test }
roles: [{ name: clerk }]
entities: [{ name: orders, fields: [{ name: title, type: string }] }]
schemas: [{ name: req, fields: [{ name: a, type: string, required: true }] }]
`;
        const contract = (capability: string, trigger: string, step: string, rules = ''): string => `${base}capabilities:
  - ${capability}
flows:
  - name: f
    trigger: ${trigger}
    steps:
      - ${step}
    on_completion: [{ name: done }]
${rules}`;
        const conversationalTrigger = '{ type: conversational, intent: x, inputs: [{ name: a, type: string }] }';
        const check = '{ name: check_it, type: validation, config: { schema_ref: req } }';

        it('refuses a wrapped payload, and an undeclared read', () => {
            expect(() => ContractParser.parse(contract(check, conversationalTrigger, '{ name: s, capability: check_it, input: { data: x } }')))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringContaining('is judged by its input map')]) }));
            expect(() => ContractParser.parse(contract(check, conversationalTrigger, '{ name: s, capability: check_it, input: { a: "{{trigger.payload.b}}" } }')))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringContaining('\'trigger.payload.b\'')]) }));
        });

        it('refuses an llm step in a headless flow', () => {
            const started = 'events: { rules: [{ name: r, on: record.created, entity: orders, do: [{ type: flow, start: f, payload: {} }] }] }';
            expect(() => ContractParser.parse(contract('{ name: think, type: llm, config: { prompt_template: x } }', '{ type: headless }', '{ name: s, capability: think, input: {} }', started)))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringContaining('has no LLM client')]) }));
        });

        it('accepts what the three hold', () => {
            expect(() => ContractParser.parse(contract(check, conversationalTrigger, '{ name: s, capability: check_it, input: { a: "{{trigger.payload.a}}" } }'))).not.toThrow();
        });
    });
});
