// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Rejection-message shape + accumulation (spec 20260723 US1 / T007, contract expression-validation.md §1).
 *
 * Every rejection names three things — what could not resolve (the reference as authored), where it
 * was written (the rule / field / check and its entity), and which site it is — in the SAME shape
 * the shipped computed-field message already uses:
 *
 *     <Site label> '<name>' on '<entity>': references unknown field '<reference>'
 *
 * and errors ACCUMULATE — three bad references report three errors, not the first, because publish
 * is a round trip and one-error-at-a-time makes it N round trips.
 */

import { profileFor, profileForEventTrigger } from '@zarel-ai/expression-core';
import { validateExpressionReferences } from '../src/expression-validator';
import type { ValidatableEntity } from '../src/expression-validator';

const claims: ValidatableEntity = {
    name: 'claims',
    fields: [
        { name: 'amount', type: 'number' },
        { name: 'billed_amount', type: 'number' },
        { name: 'approved_amount', type: 'number' },
    ],
};
const users: ValidatableEntity = {
    name: 'users',
    fields: [{ name: 'client', type: 'reference', references: 'clients' }],
};

describe('rejection message shape', () => {
    it('event rule names the rule, the entity and the reference', () => {
        const errors = validateExpressionReferences('clint == null', {
            profile: profileForEventTrigger('record.created'),
            owningEntity: 'users',
            allEntities: [users],
            where: 'Event rule \'provision_self_registration\' on \'users\'',
        });
        expect(errors).toEqual([
            'Event rule \'provision_self_registration\' on \'users\': references unknown field \'clint\'',
        ]);
    });

    it('constraint names the field locus and the reference', () => {
        const errors = validateExpressionReferences('value <= persisted.billed_amont', {
            profile: profileFor('binding.assert'),
            owningEntity: 'claims',
            allEntities: [claims],
            where: 'Constraint on \'claims.approved_amount\'',
        });
        expect(errors).toEqual([
            'Constraint on \'claims.approved_amount\': references unknown field \'billed_amont\'',
        ]);
    });

    it('check names the check, the entity and the reference', () => {
        const errors = validateExpressionReferences('billd_amount > 1', {
            profile: profileFor('checks'),
            owningEntity: 'claims',
            allEntities: [claims],
            where: 'Check \'claims.amount_sane\' on \'claims\'',
        });
        expect(errors).toEqual([
            'Check \'claims.amount_sane\' on \'claims\': references unknown field \'billd_amount\'',
        ]);
    });

    it('accumulates: three bad references yield three errors', () => {
        const errors = validateExpressionReferences('a > 1 and b > 2 and c > 3', {
            profile: profileFor('checks'),
            owningEntity: 'claims',
            allEntities: [claims],
            where: 'Check \'claims.three\' on \'claims\'',
        });
        expect(errors).toHaveLength(3);
        expect(errors.join('\n')).toContain('references unknown field \'a\'');
        expect(errors.join('\n')).toContain('references unknown field \'b\'');
        expect(errors.join('\n')).toContain('references unknown field \'c\'');
    });
});
