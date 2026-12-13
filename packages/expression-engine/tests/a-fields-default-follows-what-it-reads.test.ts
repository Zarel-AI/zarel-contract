// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What the model may see follows where a value comes from. With no `model:`, a field is the
 * strictest of its own default and every source it reads, through a chain, a navigation and an
 * aggregation's value and filter; a read nobody can resolve is taken for `reference`.
 */
import { parseExpression } from '@zarel-ai/expression-core';
import { modelVisibilityIn } from '../src/model-visibility-reads';
import { toValidatableEntity } from '../src/validatable-entity';
import { visitFieldReads } from '../src/personal-read';
import type { ValidatableEntity, ValidatableField } from '../src/expression-validator';

const read = (expression: string): ValidatableField['compute'] => ({ expression, strategy: 'read' });
const write = (expression: string): ValidatableField['compute'] => ({ expression, strategy: 'write' });

const people: ValidatableEntity = {
    name: 'people',
    fields: [
        { name: 'nick', type: 'string' },
        { name: 'birth_date', type: 'date', personal: true },
        { name: 'score', type: 'number', model: 'absent' },
        { name: 'open_national_id', type: 'string', personal: true, model: 'visible' },
        { name: 'age', type: 'number', compute: read('birth_date') },
        { name: 'is_adult', type: 'boolean', model: 'visible', compute: read('age') },
        { name: 'greeting', type: 'string', compute: read('nick') },
    ],
};
const lines: ValidatableEntity = {
    name: 'lines',
    fields: [
        { name: 'qty', type: 'number' },
        { name: 'cost', type: 'number', personal: true },
        { name: 'margin', type: 'number', model: 'absent' },
        { name: 'order', type: 'reference', references: 'orders' },
    ],
};
const users: ValidatableEntity = {
    name: 'users',
    fields: [
        { name: 'name', type: 'string' },
        { name: 'city', type: 'string' },
        { name: 'shout', type: 'string', compute: read('name') },
    ],
};
const openUsers: ValidatableEntity = { name: 'users', fields: [{ name: 'name', type: 'string', model: 'visible' }] };

function orders(fields: ValidatableField[]): ValidatableEntity {
    return {
        name: 'orders',
        fields: [
            { name: 'buyer', type: 'reference', references: 'people' },
            { name: 'items', type: 'reference[]', references: 'lines' },
            { name: 'ghost', type: 'reference', references: 'nowhere' },
            ...fields,
        ],
    };
}

/** `field` of `orders`, in the catalog above. */
function resolved(field: Omit<ValidatableField, 'name' | 'type'>, catalog: ValidatableEntity[] = [people, lines, users]): string {
    return modelVisibilityIn([orders([{ name: 'x', type: 'string', ...field }]), ...catalog])('orders', 'x');
}

describe('a field with no `model:` is the strictest of what it reads', () => {
    it.each([
        ['a read-strategy field over a `personal` one', read('buyer.birth_date'), 'reference'],
        ['a write-strategy field over a `personal` one', write('buyer.birth_date'), 'reference'],
        ['a field over an `absent` one', read('buyer.score'), 'absent'],
        ['a chain through a computed field', read('buyer.age'), 'reference'],
        ['an aggregation\'s value', read('items.sum(cost)'), 'reference'],
        ['an aggregation\'s filter', read('items.count(margin > 1)'), 'absent'],
        ['a back reference\'s value', read('lines@order.sum(cost)'), 'reference'],
        ['the strictest of two sources, the stricter second', read('buyer.birth_date + buyer.score'), 'absent'],
        ['the strictest of two sources, the stricter first', read('buyer.score + buyer.birth_date'), 'absent'],
    ])('%s', (_name, compute, visibility) => {
        expect(resolved({ compute })).toBe(visibility);
    });

    it.each([
        ['a field over a plain one', read('buyer.nick')],
        ['a chain that reads nothing hidden', read('buyer.greeting')],
        ['a count with no filter, which reads no value', read('items.count()')],
        ['a back reference count with no filter', read('lines@order.count()')],
        ['an aggregation over plain values', read('items.sum(qty)')],
        ['a computed field declared `visible`, as a source: its author opened it', read('buyer.is_adult')],
        ['a `personal` field declared `visible`, as a source', read('buyer.open_national_id')],
    ])('CONTROL — %s stays visible', (_name, compute) => {
        expect(resolved({ compute })).toBe('visible');
    });

    it.each([
        ['a hop to an entity the catalog does not hold', read('ghost.anything')],
        ['a name nothing declares', read('nothing_declares_this')],
        ['an aggregation it cannot place', read('nowhere.sum(qty)')],
        ['a computation that does not parse', read('((')],
    ])('a read it cannot resolve fails closed to `reference`: %s', (_name, compute) => {
        expect(resolved({ compute })).toBe('reference');
    });

    it('a read it cannot resolve does not hide a stricter source after it', () => {
        expect(resolved({ compute: read('ghost.anything + buyer.score') })).toBe('absent');
    });

    it('a cycle ends, on `reference`', () => {
        const catalog = [{ name: 'loop', fields: [
            { name: 'a', type: 'number', compute: read('b') },
            { name: 'b', type: 'number', compute: read('a') },
        ] }];
        expect(modelVisibilityIn(catalog)('loop', 'a')).toBe('reference');
    });

    it('a field or an entity the catalog does not hold is `reference`', () => {
        const of = modelVisibilityIn([people]);
        expect(of('people', 'nope')).toBe('reference');
        expect(of('nope', 'nick')).toBe('reference');
    });
});

describe('a value through a hidden relation comes from that relation', () => {
    const catalog = (items: Partial<ValidatableField>, order: Partial<ValidatableField> = {}): ValidatableEntity[] => [
        {
            name: 'orders',
            fields: [
                { name: 'items', type: 'reference[]', references: 'lines', ...items },
                { name: 'x', type: 'number', compute: read('items.sum(qty)') },
                { name: 'filtered', type: 'number', compute: read('items.count(qty > 1)') },
                { name: 'plain_sum', type: 'number', compute: read('items.sum()') },
                { name: 'plain_count', type: 'number', compute: read('items.count()') },
                { name: 'back', type: 'number', compute: read('lines@order.sum(qty)') },
                { name: 'back_count', type: 'number', compute: read('lines@order.count()') },
            ],
        },
        { name: 'lines', fields: [{ name: 'qty', type: 'number' }, { name: 'order', type: 'reference', references: 'orders', ...order }] },
    ];

    it.each(['x', 'filtered', 'plain_sum'])('%s, over a hidden `reference[]`, inherits it', (field) => {
        expect(modelVisibilityIn(catalog({ model: 'absent' }))('orders', field)).toBe('absent');
    });

    it('a value through a hidden back reference inherits it', () => {
        expect(modelVisibilityIn(catalog({}, { model: 'absent' }))('orders', 'back')).toBe('absent');
    });

    it.each([
        ['a `count()` over a hidden `reference[]`', catalog({ model: 'absent' }), 'plain_count'],
        ['a `count()` over a hidden back reference', catalog({}, { model: 'absent' }), 'back_count'],
        ['a value through a relation nothing hides', catalog({}), 'x'],
    ])('CONTROL — %s stays visible', (_name, entities, field) => {
        expect(modelVisibilityIn(entities)('orders', field)).toBe('visible');
    });

    it('CONTROL — no other caller of the walk reads a collection', () => {
        const reads: string[] = [];
        visitFieldReads(parseExpression('items.sum(qty)'), catalog({})[0], catalog({}), (field) => { reads.push(field.name); });
        expect(reads).toEqual(['qty']);
    });
});

describe('what a field declares is what it is', () => {
    it.each([
        ['`visible` on a field over a `personal` one', { compute: read('buyer.birth_date'), model: 'visible' as const }, 'visible'],
        ['`visible` on a field over an `absent` one', { compute: read('buyer.score'), model: 'visible' as const }, 'visible'],
        ['`reference` on a field over an `absent` one', { compute: read('buyer.score'), model: 'reference' as const }, 'reference'],
        ['`absent` on a field over plain ones', { compute: read('buyer.nick'), model: 'absent' as const }, 'absent'],
    ])('%s', (_name, field, visibility) => {
        expect(resolved(field)).toBe(visibility);
    });
});

describe('a person\'s name', () => {
    const inUsers = (catalog: ValidatableEntity[], field: string): string => modelVisibilityIn(catalog)('users', field);

    it('`users.name` is `reference` by the predicate that treats it as sealed', () => {
        expect(inUsers([users], 'name')).toBe('reference');
    });

    it('`model:` on it is honoured like any field\'s', () => {
        expect(inUsers([openUsers], 'name')).toBe('visible');
    });

    it('a field computed over it follows it, and a field of another name does not', () => {
        expect(inUsers([users], 'shout')).toBe('reference');
        expect(inUsers([users], 'city')).toBe('visible');
    });

    it('CONTROL — a field called `name` on another entity is a field like any other', () => {
        expect(modelVisibilityIn([{ name: 'plans', fields: [{ name: 'name', type: 'string' }] }])('plans', 'name')).toBe('visible');
    });

    it('reading the actor\'s name reads it', () => {
        expect(resolved({ compute: read('actor.name') })).toBe('reference');
        expect(resolved({ compute: read('actor.name') }, [people, lines, openUsers])).toBe('visible');
    });

    it('with no `users` in the catalog the actor\'s name cannot be placed, so it fails closed', () => {
        expect(resolved({ compute: read('actor.name') }, [people, lines])).toBe('reference');
    });
});

describe('a `bind` target reads its source', () => {
    it('a source that is a person\'s name hides its target', () => {
        expect(resolved({ bind: 'actor.name' })).toBe('reference');
    });

    it('CONTROL — the sources a contract can name today hold no hidden field', () => {
        expect(resolved({ bind: 'actor.user_name' })).toBe('visible');
        expect(resolved({ bind: 'actor.tenant_name' })).toBe('visible');
    });
});

describe('the one mapper carries what the walk needs', () => {
    it('a declaration, a binding\'s source and `personal`, and nothing for an `assert`', () => {
        const entity = toValidatableEntity({
            name: 'orders',
            fields: [
                { name: 'a', field_type: 'string', model_visibility: 'absent', is_personal: true },
                { name: 'b', field_type: 'string', binding: { bind: 'actor.user_name' }, model_visibility: null },
                { name: 'c', field_type: 'string', binding: { assert: 'value > 1' } },
            ],
        });
        expect(entity.fields[0]).toMatchObject({ model: 'absent', personal: true });
        expect(entity.fields[1]).toMatchObject({ bind: 'actor.user_name', personal: false });
        expect(entity.fields[1]).not.toHaveProperty('model');
        expect(entity.fields[2]).not.toHaveProperty('bind');
    });
});
