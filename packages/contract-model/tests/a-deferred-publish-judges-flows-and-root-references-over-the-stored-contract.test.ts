// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A publish judges the flow-family and root reference passes over the contract it leaves the
 * tenant holding, and so the document check defers them, as it defers the entity reference passes.
 *
 * An `upsert` fragment may name what only storage declares: a flow whose step names a capability the
 * fragment omits, a headless flow a stored rule starts, an action on a stored entity, a
 * quota on a stored role. Judged over the document, each was refused though the contract the publish
 * leaves resolves it; `effectiveContractRefusals` judges the same passes over that contract.
 *
 * What is a declaration's own is NOT handed over: a flow's step graph, a schema's `required`, the
 * uniqueness of a section's names. The document is judged by those whatever the option says.
 */
import { ValidationError } from '@zarel-ai/core';
import { validateContract } from '../src/parser/contract-validator';
import { SystemContractSchema, type SystemContract } from '../src/parser/contract-schema';

/** A fragment naming a capability, a rule, an entity and a role that only the stored contract declares. */
function fragment(dependsOn: ReadonlyArray<string> = []): SystemContract {
    return SystemContractSchema.parse({
        entities: [{ name: 'notes', fields: [{ name: 'body', type: 'string' }] }],
        actions: [{ name: 'close_order', entity: 'orders', type: 'update' }],
        flows: [{
            name: 'settle',
            trigger: { type: 'headless' },
            steps: [
                { name: 'close_it', capability: 'close', input: {} },
                { name: 'note_it', capability: 'note', input: {}, depends_on: [...dependsOn] },
            ],
        }],
        quotas: [{ role: 'clerk', caps: [{ measure: 'turns', scope: 'user', window: 'day', max: 10 }] }],
    });
}

describe('a deferred publish judges flows and root references over the contract it leaves', () => {
    it('refuses the fragment\'s unresolved names when it is judged over itself', () => {
        for (const options of [undefined, { effectiveContractRules: 'document' as const }]) {
            expect(() => validateContract(fragment(), options)).toThrow(ValidationError);
        }
    });

    it('leaves them to the stored contract when the publish defers', () => {
        expect(() => validateContract(fragment(), { effectiveContractRules: 'deferred' })).not.toThrow();
    });

    it('still judges a flow\'s own step graph on the document when the publish defers', () => {
        expect(() => validateContract(fragment(['ghost']), { effectiveContractRules: 'deferred' }))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/Flow 'settle', step 'note_it': depends_on 'ghost' does not exist/)]) }));
    });
});
