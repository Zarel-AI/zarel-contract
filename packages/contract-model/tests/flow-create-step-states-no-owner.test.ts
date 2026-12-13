// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A flow step that creates records does not state their owner: the record is owned by the flow's
 * actor, and naming anyone else is an owner-assignment authority a flow step does not carry. The
 * runtime refuses such a step; publish refuses it first.
 */
import { validateCreateStepsStateNoOwner } from '../src/parser/contract-validator-flow';
import type { SystemContract } from '../src/parser/contract-schema';

function contract(input: Record<string, unknown>, actionRef = 'open_request', actionType = 'create'): SystemContract {
    return {
        entities: [{ name: 'requests', fields: [] }],
        actions: [{ name: 'open_request', entity: 'requests', type: actionType }],
        flows: [{ name: 'intake', steps: [{ name: 'create_it', action: actionRef, input }] }],
    } as unknown as SystemContract;
}

describe('validateCreateStepsStateNoOwner', () => {
    it('refuses a named create action whose step states owner_name', () => {
        expect(() => validateCreateStepsStateNoOwner(contract({ owner_name: '{{state.customer}}' })))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/cannot state owner_name/)]) }));
    });

    it('admits a create step that leaves the owner to the seam', () => {
        expect(() => validateCreateStepsStateNoOwner(contract({ topic: '{{state.topic}}' }))).not.toThrow();
    });

    it('does not judge a step that is not a create', () => {
        expect(() => validateCreateStepsStateNoOwner(contract({ owner_name: 'x' }, 'open_request', 'update'))).not.toThrow();
    });
});
