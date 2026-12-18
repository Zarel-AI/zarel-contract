// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `contracts` §6: every tenant keeps the defence the ratio gave, including one whose contract
 * says nothing about it, and a contract's own `confirm` on the field replaces the default.
 */

import { validateHeadlessFlowConfirms } from '../src/parser/contract-validator-headless-confirm';
import { listGuardedBy, listsLeftToTheDefault, removalConsentChecksOf } from '../src/parser/removal-consent';
import type { CheckTrigger } from '../src/domain/types/schema';
import type { FlowShape } from '../src/parser/contract-validator-flow';

const namesOf = (checks: ReadonlyArray<{ readonly name: string }>): readonly string[] => checks.map((check) => check.name);

describe('the default of each list field', () => {
    it('asks every role that may update, on an update of the list, by removal and not by inequality, marked derived', () => {
        expect(removalConsentChecksOf({}, ['items'])).toEqual([{
            name: '_removal_from_items',
            on: [{ update: ['items'] }],
            expression: 'removes(persisted.items, items)',
            approved_by: 'actor',
            message: 'removal_from_items',
            producer: 'derived',
        }]);
    });

    it('reads its list back from its trigger, and from no check the loader did not derive, whatever its name', () => {
        const [consent] = removalConsentChecksOf({}, ['items']);
        expect(consent === undefined ? undefined : listGuardedBy(consent)).toBe('items');
        expect(listGuardedBy({ on: [{ update: ['items'] }] })).toBeUndefined();
    });

    it('is not replaced by a consent already derived, so a composed contract still leaves the list to it', () => {
        expect(listsLeftToTheDefault({ checks: removalConsentChecksOf({}, ['items']) }, ['items'])).toEqual(['items']);
    });

    it('asks one check per field, each by its own name', () => {
        expect(namesOf(removalConsentChecksOf({}, ['items', 'archived']))).toEqual(['_removal_from_items', '_removal_from_archived']);
    });

    it.each(['sync', 'data_file', 'capability'] as const)('is none for an entity %s writes, which asks nobody', (writer) => {
        expect(removalConsentChecksOf({ records: { writer, ...(writer === 'sync' ? { sync: { key: 'k', source: 's' } } : {}) } }, ['items'])).toEqual([]);
    });
});

describe('precedence: a contract\'s own confirm on the field replaces the default, and nothing else does', () => {
    const own = (expression: string, asks = true, on: readonly CheckTrigger[] = ['update']): { readonly checks: ReadonlyArray<{ readonly on: readonly CheckTrigger[]; readonly approved_by?: 'actor'; readonly expression: string }> } => ({
        checks: [{ on, ...(asks ? { approved_by: 'actor' as const } : {}), expression }],
    });

    it.each([
        ['reading the list as it stands', 'items.count() == 0'],
        ['reading the list as it stood', 'persisted.items == null'],
        ['comparing the two', 'items != persisted.items'],
        ['its own use of the function', 'removes(persisted.items, items) and total > 10'],
    ])('a confirm %s replaces it', (_reads, expression) => {
        expect(removalConsentChecksOf(own(expression), ['items'])).toEqual([]);
    });

    it.each([
        ['a deny on the resulting state, which answers the other question', own('items.count() == 0', false)],
        ['a confirm reading another field', own('total > 10')],
        ['a confirm reading another list', own('archived.count() == 0')],
        ['a confirm that runs only on create', own('items.count() == 0', true, ['create'])],
        ['a reverse aggregation over an entity named like the field', own('items@order.count() == 0')],
    ])('%s does not', (_what, entity) => {
        expect(namesOf(removalConsentChecksOf(entity, ['items']))).toEqual(['_removal_from_items']);
    });

    it('replaces only the field it reads', () => {
        expect(namesOf(removalConsentChecksOf(own('items.count() == 0'), ['items', 'archived']))).toEqual(['_removal_from_archived']);
    });
});

/** A check as the wire declares it: the shape the validator reads, plus the `approvers` its go-ahead also carries. */
type DeclaredCheck = NonNullable<FlowShape['entities'][number]['checks']>[number] & { readonly approvers?: number | undefined };

describe('a headless step that writes a list has someone to ask', () => {
    const contract = (input: Record<string, unknown>, checks: readonly DeclaredCheck[] = []): FlowShape => ({
        // `manager` decides every approval of orders: the grant alone says who.
        authorization: [{ role: 'manager', grants: [{ on: 'records/orders', actions: [{ read: { fields: { kind: 'all' } } }, { approve: { transitions: { kind: 'all' }, checks: { kind: 'all' } } }] }] }],
        entities: [{ name: 'orders', checks, fields: [{ name: 'items', type: 'reference[]' }, { name: 'title', type: 'string' }] }],
        actions: [{ name: 'edit_order', entity: 'orders', type: 'update' }],
        flows: [{ name: 'nightly', trigger: { type: 'headless' }, steps: [{ name: 'edit', action: 'edit_order', input }] }],
    } as unknown as FlowShape);

    it.each([
        ['a whole array', { items: [1] }],
        ['a set', { items: { set: [1] } }],
        ['a disconnect', { items: { disconnect: [1] } }],
        ['a template', { items: '{{ input.items }}' }],
    ])('refuses %s with only the default to ask, naming the field', (_how, input) => {
        expect(validateHeadlessFlowConfirms(contract(input))).toEqual([expect.stringContaining('\'orders.items\' is written, a removal from it asks for consent')]);
    });

    it.each([
        ['a step that does not write the list', { title: 'x' }],
        ['a bare connect, which can remove nothing', { items: { connect: [1] } }],
    ])('admits %s', (_how, input) => {
        expect(validateHeadlessFlowConfirms(contract(input))).toEqual([]);
    });

    it('admits a contract\'s own confirm on the field that names who decides', () => {
        expect(validateHeadlessFlowConfirms(contract({ items: { set: [1] } }, [
            { name: 'emptied', on: ['update'], approved_by: 'others', expression: 'items.count() == 0' },
        ]))).toEqual([]);
    });
});
