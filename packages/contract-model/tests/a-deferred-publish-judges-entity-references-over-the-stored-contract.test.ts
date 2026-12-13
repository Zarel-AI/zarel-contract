// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A publish judges the entity reference passes over the contract it leaves the tenant
 * holding, and so the document check defers them.
 *
 * An `upsert` fragment may name what only storage declares: a field `references: customers` whose
 * `customers` entity the fragment omits, a `display_field` on it, a transition allowing a role the
 * fragment does not restate. Judged over the document, each was refused though the contract the
 * publish leaves resolves it; `effectiveContractRefusals` judges the same passes over that contract,
 * so `effectiveContractRules: 'deferred'` hands them over the way it hands over tool-name collisions.
 *
 * The structural half of the transition pass is NOT handed over: a field's state machine is the
 * field's own, so the document is judged by it whatever the option says.
 */
import { ValidationError } from '@zarel-ai/core';
import { validateContract } from '../src/parser/contract-validator';
import { SystemContractSchema, type SystemContract } from '../src/parser/contract-schema';

/** The fixture as the parser hands it on: `SystemContractSchema.parse`, then `validateContract`. */
function publishable(draft: unknown): SystemContract {
    return SystemContractSchema.parse(draft);
}

/** A fragment naming an entity and a role that only the stored contract declares. */
function fragment(transition: { name: string }): SystemContract {
    return publishable({
        entities: [{
            name: 'tickets',
            display_field: 'title',
            default_sort: [{ field: 'title', dir: 'asc' }],
            fields: [
                { name: 'title', type: 'string' },
                { name: 'customer', type: 'reference', references: 'customers', display_field: 'full_name' },
                {
                    name: 'status', type: 'enum', options: ['open', 'closed'], default: 'open',
                    transitions: [{ ...transition }],
                },
            ],
        }],
    });
}

const RESOLVES = { name: 'open->closed' };

describe('a deferred publish judges entity references over the contract it leaves', () => {
    it('refuses the fragment\'s unresolved references when it is judged over itself', () => {
        for (const options of [undefined, { effectiveContractRules: 'document' as const }]) {
            expect(() => validateContract(fragment(RESOLVES), options)).toThrow(ValidationError);
        }
    });

    it('leaves them to the stored contract when the publish defers', () => {
        expect(() => validateContract(fragment(RESOLVES), { effectiveContractRules: 'deferred' })).not.toThrow();
    });

    it('still judges a field\'s state machine on the document when the publish defers', () => {
        expect(() => validateContract(fragment({ name: 'closed->open' }), { effectiveContractRules: 'deferred' }))
            .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/default value 'open' must appear as 'from' in at least one transition \(unreachable initial state\)/)]) }));
    });
});
