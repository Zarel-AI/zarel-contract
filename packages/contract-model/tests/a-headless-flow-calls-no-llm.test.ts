// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A publish refuses an `llm` capability in a step of a `headless` flow, the rule
 * `task-worker-is-llm-free` states for the binary that runs it. It is judged through the door a
 * publish and a granular edit both go through, `flowViolations`.
 */
import { flowViolations } from '../src/parser/contract-validator-flow';
import type { FlowShape } from '../src/parser/contract-validator-flow';

const LLM = { name: 'assess', type: 'llm', config: { prompt_template: 'x' } };
const RULES = { name: 'decide', type: 'rule_engine', config: { rules: [], default: { action: 'review' } } };
const START = { events: { rules: [{ name: 'r', on: 'record.created', entity: 'e', do: [{ type: 'flow', start: 'f' }] }] } };

function shape(type: 'headless' | 'conversational', capability: string): FlowShape {
    const trigger = type === 'headless' ? { type } : { type, intent: 'x' };
    return {
        entities: [{ name: 'e', fields: [] }],
        capabilities: [LLM, RULES],
        flows: [{
            name: 'f',
            trigger,
            // Every other pass reads each capability as used, so only this refusal can answer.
            steps: [
                { name: 'a', capability, input: {} },
                { name: 'b', capability: capability === LLM.name ? RULES.name : LLM.name, input: {}, ...(capability === LLM.name ? {} : { condition: 'false' }) },
            ],
        }],
        ...(type === 'headless' ? START : {}),
    } as unknown as FlowShape;
}

const refusals = (contract: FlowShape): string[] => flowViolations(contract).filter((m) => m.includes('has no LLM client'));

describe('a headless flow calls no LLM', () => {
    it('refuses an llm step in a headless flow, naming the flow, the step and the capability', () => {
        const [only, ...rest] = refusals(shape('headless', LLM.name));
        expect(rest).toEqual([]);
        expect(only).toContain('Flow \'f\' is headless');
        expect(only).toContain('step \'a\'');
        expect(only).toContain('\'assess\'');
    });

    it('refuses every llm step at once, so an author fixes them in one round trip', () => {
        const contract = shape('headless', LLM.name);
        const flow = contract.flows?.[0] as unknown as { steps: Array<{ name: string; capability: string; input: object }> };
        flow.steps.push({ name: 'c', capability: LLM.name, input: {} });
        expect(refusals(contract)).toHaveLength(2);
    });

    it('accepts the same llm step in a conversational flow, where a turn has a client', () => {
        expect(refusals(shape('conversational', LLM.name))).toEqual([]);
    });

    it('does not read a rule_engine step in a headless flow as an llm one', () => {
        const contract = shape('headless', RULES.name);
        const flow = contract.flows?.[0] as unknown as { steps: Array<{ name: string }> };
        flow.steps = flow.steps.filter((s) => s.name === 'a');
        expect(refusals(contract)).toEqual([]);
    });
});
