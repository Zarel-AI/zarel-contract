// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A `validation` step is judged by its `input:` map, so a map that lacks a property the schema
 * requires fails on every run. `fintech_credit` and `support_triage` both shipped one, wrapping
 * the payload as `data: "{{trigger.payload}}"`, and no run of either flow could pass its first step.
 */
import { flowViolations } from '../src/parser/contract-validator-flow';
import type { FlowShape } from '../src/parser/contract-validator-flow';

function shape(input: Record<string, unknown>): FlowShape {
    return {
        entities: [],
        capabilities: [{ name: 'check_it', type: 'validation', config: { schema_ref: 'request' } }],
        schemas: [{ name: 'request', take: [], fields: [{ name: 'account_id', required: true }, { name: 'amount', required: true }, { name: 'note' }] }],
        flows: [{ name: 'f', trigger: { type: 'conversational', intent: 'x' }, steps: [{ name: 'validate', capability: 'check_it', ...(input ? { input } : {}) }] }],
    } as unknown as FlowShape;
}

const refusals = (contract: FlowShape): string[] => flowViolations(contract).filter((m) => m.includes('is judged by its input map'));

describe('a validation step names what its schema requires', () => {
    it('refuses the wrapped payload, naming every property the map lacks', () => {
        const [only, ...rest] = refusals(shape({ data: '{{trigger.payload}}' }));
        expect(rest).toEqual([]);
        expect(only).toContain('Flow \'f\', step \'validate\'');
        expect(only).toContain('\'account_id\', \'amount\'');
        expect(only).toContain('schema \'request\'');
    });

    it('refuses one missing property, and names only it', () => {
        const [only] = refusals(shape({ account_id: 1 }));
        expect(only).toContain('names no \'amount\'');
    });

    it('accepts any map under on_failure: continue, which answers success with the errors', () => {
        const contract = shape({ data: 'x' });
        const capability = contract.capabilities?.[0] as unknown as { config: Record<string, unknown> };
        capability.config.on_failure = 'continue';
        expect(refusals(contract)).toEqual([]);
    });

    it('accepts a map naming each required property, optional ones left out', () => {
        expect(refusals(shape({ account_id: '{{trigger.payload.account_id}}', amount: 1 }))).toEqual([]);
    });
});
