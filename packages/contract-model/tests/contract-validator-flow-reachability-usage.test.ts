// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Spec 20260717-accounts-trigger-model — QI-001 (headless reachability) + QI-002 (declared=implemented).
 */
import { validateHeadlessFlowReachability, validateCapabilityUsage } from '../src/parser/contract-validator-flow';
import type { SystemContract } from '../src/parser/contract-schema';

function makeContract(overrides: Partial<SystemContract> = {}): SystemContract {
    return {
        spec_version: '1.0' as never,
        metadata: { name: 'test-tenant' } as never,
        roles: [] as never,
        entities: [] as never,
        ...overrides,
    } as SystemContract;
}

const step = (capability: string): { name: string; capability: string; input: Record<string, never> } => ({ name: 'do_it', capability, input: {} });

describe('validateHeadlessFlowReachability (QI-001)', () => {
    it('passes when a headless flow is started by a rule flow-effect', () => {
        const c = makeContract({
            flows: [{ name: 'react_flow', trigger: { type: 'headless' }, steps: [step('cap_x')] }] as never,
            events: { rules: [{ name: 'r', on: 'record.created', entity: 'e', do: [{ type: 'flow', start: 'react_flow' }] }] } as never,
        });
        expect(() => validateHeadlessFlowReachability(c)).not.toThrow();
    });

    it('throws when a headless flow is started by no rule (unreachable)', () => {
        const c = makeContract({
            flows: [{ name: 'orphan_flow', trigger: { type: 'headless' }, steps: [step('cap_x')] }] as never,
            events: { rules: [] } as never,
        });
        expect(() => validateHeadlessFlowReachability(c)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/unreachable/)]) }));
    });

    it('passes a conversational flow that no rule starts (reachable by surfacing)', () => {
        const c = makeContract({
            flows: [{ name: 'talk_flow', trigger: { type: 'conversational', intent: 'x' }, steps: [step('cap_x')] }] as never,
        });
        expect(() => validateHeadlessFlowReachability(c)).not.toThrow();
    });
});

describe('validateCapabilityUsage (QI-002)', () => {
    it('passes when every declared capability is used by a flow step', () => {
        const c = makeContract({
            capabilities: [{ name: 'cap_used', type: 'validation', config: { schema_ref: 's' } }] as never,
            flows: [{ name: 'f', trigger: { type: 'headless' }, steps: [step('cap_used')] }] as never,
        });
        expect(() => validateCapabilityUsage(c)).not.toThrow();
    });

    it('throws when a declared capability is referenced by no flow step (orphan)', () => {
        const c = makeContract({
            capabilities: [{ name: 'cap_orphan', type: 'validation', config: { schema_ref: 's' } }] as never,
            flows: [{ name: 'f', trigger: { type: 'headless' }, steps: [step('cap_used')] }] as never,
        });
        expect(() => validateCapabilityUsage(c)).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/cap_orphan.*no flow step|declared but referenced by no flow step/)]) }));
    });

    it('passes when there are no capabilities', () => {
        expect(() => validateCapabilityUsage(makeContract())).not.toThrow();
    });
});
