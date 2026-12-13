// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The transition ruling (2026-12-07) retired four spellings of the state machine: a transition's `from` and `to`
 * (it is named `<from>-><to>`), a grant's `edges:` (`transitions:`) and a check's `{ transition }` trigger (`{ transition }`). A contract
 * written from an older template is told where each went, not that the key is unknown.
 */
import { findRetiredKeys } from '../src/parser/retired-keys';

const document = {
    entities: [{
        name: 'orders',
        fields: [{ name: 'status', transitions: [{ name: 'open->paid', from: 'open', to: 'paid', rules: [{ condition: 'total > 0', message: 'total_required' }] }] }],
        checks: [{ name: 'c', on: [{ edge: 'status.open->paid' }] }],
    }],
    actions: [{ name: 'close', entity: 'orders', type: 'update', effects: { writes: [{ entity: 'orders', field: 'status' }], triggers: ['order.closed'] }, enforcement: 'advisory' }],
    authorization: [{
        role: 'clerk',
        grants: [{ on: 'records/orders', actions: [{ update: { fields: { kind: 'all' }, edges: ['status.open->paid'] } }, { approve: { transitions: { kind: 'all' }, checks: { kind: 'all' }, edges: ['status.open->paid'] } }] }],
    }],
};

describe('a retired transition key', () => {
    const errors = findRetiredKeys(document);

    it.each([
        ['entities[0].fields[0].transitions[0].from', /<from>-><to>/],
        ['entities[0].fields[0].transitions[0].to', /<from>-><to>/],
        ['entities[0].fields[0].transitions[0].rules', /\{ kind: transition, transition: /],
        ['authorization[0].grants[0].actions[0].update.edges', /`\{ field: <field>, transitions: \{ kind: only/],
        ['authorization[0].grants[0].actions[1].approve.edges', /`\{ field: <field>, transitions: \{ kind: only/],
        ['entities[0].checks[0].on[0].edge', /\{ kind: transition, transition: /],
        ['actions[0].effects.triggers', /`events\.rules`/],
        ['actions[0].enforcement', /always bind/],
    ])('%s is refused, naming its successor', (where, guidance) => {
        const error = errors.find((e) => e.startsWith(`\`${where}\``));
        expect(error).toMatch(guidance);
    });

    it('refuses nothing in a contract written with the transition spelling', () => {
        const clean = {
            entities: [{
                name: 'orders',
                fields: [{ name: 'status', transitions: [{ name: 'open->paid' }] }],
                checks: [{ name: 'c', on: [{ kind: 'transition', transition: 'status.open->paid' }] }],
            }],
            authorization: [{ role: 'clerk', grants: [{ on: 'records/orders', actions: [{ update: { fields: { kind: 'all' } } }] }] }],
        };
        expect(findRetiredKeys(clean)).toEqual([]);
    });
});
