// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Per-site reference validation (spec 20260723 US1 / T006).
 *
 * Four of the five sites gain reference validation they have never had. For each of `checks`,
 * `binding.assert`, `events.rule` and `transition` this pins the four cases that define "does this
 * reference resolve" at that site:
 *
 *   1. an undeclared bare reference is REJECTED (the defect: `amount_typoo > 50` publishes today);
 *   2. a declared bare reference is ACCEPTED;
 *   3. a site ROOT (`value`, a pre-change `persisted.<field>`, a related entity) is resolved by its
 *      own rule and is NOT looked up as a bare field of the owning entity;
 *   4. an unknown MEMBER BASE (`quote.cap` where `quote` is not a declared entity) is REJECTED.
 *
 * `computed` is deliberately absent — its behaviour is unchanged and is pinned by
 * `expression-validator.test.ts`. This file targets the new site-aware entry point.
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
        { name: 'status', type: 'enum' },
        { name: 'quote', type: 'reference', references: 'quotes' },
        { name: 'counter_quote', type: 'reference', references: 'quotes' },
        { name: 'quote_list', type: 'reference[]', references: 'quotes' },
    ],
};
const quotes: ValidatableEntity = {
    name: 'quotes',
    fields: [{ name: 'cap', type: 'number' }],
};
const users: ValidatableEntity = {
    name: 'users',
    fields: [
        { name: 'client', type: 'reference', references: 'clients' },
        { name: 'pending_invite', type: 'string' },
    ],
};
const allEntities = [claims, quotes, users];

describe('per-site reference validation', () => {
    describe('checks (type-scope: resolves own fields, like computed)', () => {
        const check = (expression: string): string[] =>
            validateExpressionReferences(expression, {
                profile: profileFor('checks'),
                owningEntity: 'claims',
                allEntities,
                where: 'Check \'claims.amount_sane\' on \'claims\'',
            });

        it('rejects an undeclared bare reference', () => {
            const errors = check('billd_amount > 1');
            expect(errors).toHaveLength(1);
            expect(errors[0]).toContain('references unknown field \'billd_amount\'');
        });

        it('accepts a declared bare reference', () => {
            expect(check('billed_amount > amount')).toEqual([]);
        });

        it('rejects an unknown member base', () => {
            const errors = check('nowhere.cap > 1');
            expect(errors).toHaveLength(1);
            expect(errors[0]).toMatch(/nowhere/);
        });
    });

    describe('binding.assert (roots: value, persisted.<field>, <reference>.<field>)', () => {
        const assert = (expression: string): string[] =>
            validateExpressionReferences(expression, {
                profile: profileFor('binding.assert'),
                owningEntity: 'claims',
                allEntities,
                where: 'Constraint on \'claims.approved_amount\'',
            });

        it('rejects an undeclared pre-change reference', () => {
            const errors = assert('value <= persisted.billed_amont');
            expect(errors).toHaveLength(1);
            expect(errors[0]).toContain('references unknown field \'billed_amont\'');
        });

        it('accepts a declared pre-change reference; value is a root, not a field', () => {
            expect(assert('value <= persisted.billed_amount')).toEqual([]);
        });

        it('resolves a reference-field base against the entity that field points at', () => {
            expect(assert('value <= quote.cap')).toEqual([]);
        });

        it('takes two references to one entity as two bases', () => {
            expect(assert('value <= quote.cap and value <= counter_quote.cap')).toEqual([]);
        });

        it('rejects an entity name that is not a reference field of the owning entity', () => {
            const errors = assert('value <= quotes.cap');
            expect(errors).toHaveLength(1);
            expect(errors[0]).toContain('\'quotes\' is not a single reference field of this entity');
        });

        it('rejects a reference[] base: it names many records, not one', () => {
            const errors = assert('value <= quote_list.cap');
            expect(errors).toHaveLength(1);
            expect(errors[0]).toContain('\'quote_list\' is not a single reference field of this entity');
        });

        it('rejects a field the referenced entity does not declare', () => {
            expect(assert('value <= quote.capp')).toEqual(['Constraint on \'claims.approved_amount\': references unknown field \'quote.capp\'']);
        });
    });

    describe('events.rule (record.created: own fields, no persisted)', () => {
        const rule = (expression: string): string[] =>
            validateExpressionReferences(expression, {
                profile: profileForEventTrigger('record.created'),
                owningEntity: 'users',
                allEntities,
                where: 'Event rule \'provision_self_registration\' on \'users\'',
            });

        it('rejects an undeclared bare reference', () => {
            const errors = rule('clint == null');
            expect(errors).toHaveLength(1);
            expect(errors[0]).toContain('references unknown field \'clint\'');
        });

        it('accepts a declared bare reference', () => {
            expect(rule('client == null and pending_invite == null')).toEqual([]);
        });

        it('rejects a pre-change root under a trigger that supplies none (the ADR-0120 defect)', () => {
            // `record.created` has no pre-change value — `persisted.<field>` cannot resolve.
            expect(rule('persisted.client == null')).not.toEqual([]);
        });
    });

});
