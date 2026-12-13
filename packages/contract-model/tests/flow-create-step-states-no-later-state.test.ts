// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A flow step that creates records states none of their state-machine fields at a state other than
 * the initial one: the record seam refuses such a create on every run, so publish refuses
 * the step first. `register_provisioning` shipped `status: active` on its create for months while the
 * create stripped it.
 */
import { ValidationError } from '@zarel-ai/core';
import { flowViolations, validateCreateStepsStateNoLaterState } from '../src/parser/contract-validator-flow';
import { validateContract } from '../src/parser/contract-validator';
import { storedContractShapeOf, type StoredContractSource } from '../src/parser/contract-validator-stored';
import type { SystemContract } from '../src/parser/contract-schema';

const STATUS = {
    name: 'status',
    type: 'enum',
    options: ['prospect', 'active'],
    default: 'prospect',
    transitions: [{ from: 'prospect', to: 'active' }],
};

function contract(input: Record<string, unknown>, actionType = 'create', field: Record<string, unknown> = STATUS): SystemContract {
    return {
        entities: [{ name: 'clients', fields: [{ name: 'primary_email', type: 'string' }, field] }],
        actions: [{ name: 'register', entity: 'clients', type: actionType, effects: { writes: [{ entity: 'clients', field: 'primary_email' }] } }],
        flows: [{ name: 'signup', trigger: { type: 'conversational' }, steps: [{ name: 'create_client', action: 'register', input }] }],
    } as unknown as SystemContract;
}

const REFUSAL = expect.objectContaining({
    errors: [expect.stringMatching(/step 'create_client'.*cannot state status 'active'.*initial state 'prospect'/)],
});

describe('validateCreateStepsStateNoLaterState', () => {
    it('refuses a create step that states a later state, naming the step, the value and the initial state', () => {
        expect(() => validateCreateStepsStateNoLaterState(contract({ primary_email: '{{state.email}}', status: 'active' })))
            .toThrow(REFUSAL);
    });

    it('has no initial state to guess for a field with no default: publish refuses that field first', () => {
        const { default: _default, ...noDefault } = STATUS;
        expect(() => validateContract(contract({ status: 'prospect' }, 'create', noDefault), { effectiveContractRules: 'document' }))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/must have a default value \(initial state\)/)]) }));
    });

    it('admits the initial state, a step that states none, and a template only a run can resolve', () => {
        expect(() => validateCreateStepsStateNoLaterState(contract({ status: 'prospect' }))).not.toThrow();
        expect(() => validateCreateStepsStateNoLaterState(contract({ primary_email: 'a@b.c' }))).not.toThrow();
        expect(() => validateCreateStepsStateNoLaterState(contract({ status: '{{state.status}}' }))).not.toThrow();
    });

    it('does not judge a step that is not a create: an update is how a later state is reached', () => {
        expect(() => validateCreateStepsStateNoLaterState(contract({ status: 'active' }, 'update'))).not.toThrow();
    });

    it('does not judge a field no state machine governs', () => {
        const plain = { name: 'status', type: 'enum', options: ['prospect', 'active'], default: 'prospect' };
        expect(() => validateCreateStepsStateNoLaterState(contract({ status: 'active' }, 'create', plain))).not.toThrow();
    });

    it('is a refusal of the publish itself, and of a deferred one judged over the stored contract', () => {
        expect(() => validateContract(contract({ status: 'active' }), { effectiveContractRules: 'document' }))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/cannot state status 'active'/)]) }));
        // A deferred publish leaves it to the contract the tenant will hold, as every cross-declaration pass.
        let deferred: readonly string[] = [];
        try {
            validateContract(contract({ status: 'active' }), { effectiveContractRules: 'deferred' });
        } catch (error) {
            // A refusal's words are its `errors`; its message is always 'Validation failed'.
            if (!(error instanceof ValidationError)) throw error;
            deferred = error.errors;
        }
        expect(deferred.filter((e) => e.includes('cannot state status'))).toEqual([]);
        // The stored field spells its default `default_value` and its type `field_type`; the shape reads both.
        const held = storedContractShapeOf({
            entities: [{ name: 'clients', fields: [
                { name: 'primary_email', field_type: 'string' },
                { name: 'status', field_type: 'enum', options: STATUS.options, default_value: 'prospect', transitions: STATUS.transitions },
            ] }],
            actions: [{ name: 'register', entity: 'clients', type: 'create', effects: { writes: [{ entity: 'clients', field: 'primary_email' }] } }],
            flows: [{ name: 'signup', trigger: { type: 'conversational' }, steps: [{ name: 'create_client', action: 'register', input: { status: 'active' } }] }],
        } as unknown as StoredContractSource);
        expect(flowViolations(held)).toEqual(expect.arrayContaining([expect.stringMatching(/step 'create_client'.*cannot state status 'active'.*initial state 'prospect'/)]));
    });
});
