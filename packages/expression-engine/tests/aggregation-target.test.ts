// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-004 §4 — single-source collection→target resolution. `resolveAggregationTarget`
 * matches a forward `reference[]` by NAME and only by name, resolves a reverse
 * `backRef` to the named entity, and returns `null` when unresolvable.
 */
import type { AggregationNode } from '@zarel-ai/expression-core';
import { resolveAggregationTarget } from '../src/aggregation-target.js';
import type { ValidatableEntity } from '../src/expression-validator.js';

const orderItems: ValidatableEntity = {
    name: 'order_items',
    fields: [{ name: 'span', type: 'duration' }],
};
const owner: ValidatableEntity = {
    name: 'orders',
    fields: [
        { name: 'items', type: 'reference[]', references: 'order_items' },
        { name: 'qty', type: 'number' },
    ],
};
const apps: ValidatableEntity = {
    name: 'apps',
    fields: [{ name: 'client', type: 'reference', references: 'orders' }],
};
const all = [orders(), orderItems, apps];
function orders(): ValidatableEntity { return owner; }

function agg(collection: string, extra: Partial<AggregationNode> = {}): AggregationNode {
    return { type: 'Aggregation', collection, fn: 'sum', ...extra };
}

describe('resolveAggregationTarget', () => {
    it('resolves a forward aggregation by the reference[] field NAME', () => {
        expect(resolveAggregationTarget(agg('items'), owner, all)).toBe(orderItems);
    });

    it('does not resolve a forward aggregation by the name of the entity its field targets', () => {
        expect(resolveAggregationTarget(agg('order_items'), owner, all)).toBeNull();
    });

    it('resolves a reverse (backRef) aggregation to the named entity', () => {
        expect(resolveAggregationTarget(agg('apps', { backRef: 'client' }), owner, all)).toBe(apps);
    });

    it('returns null when the collection is not a reference[] on the owner', () => {
        expect(resolveAggregationTarget(agg('qty'), owner, all)).toBeNull();
        expect(resolveAggregationTarget(agg('nonexistent'), owner, all)).toBeNull();
    });

    it('returns null when the target entity is absent from the catalog', () => {
        const dangling: ValidatableEntity = {
            name: 'x',
            fields: [{ name: 'items', type: 'reference[]', references: 'gone' }],
        };
        expect(resolveAggregationTarget(agg('items'), dangling, [dangling])).toBeNull();
    });
});
