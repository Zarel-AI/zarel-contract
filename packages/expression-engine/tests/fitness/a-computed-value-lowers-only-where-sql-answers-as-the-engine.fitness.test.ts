// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `lowerComputedValue` — the one authority for "can SQL evaluate this read-strategy computed field
 * for every row", which a list filters and orders by and every surface that publishes what a list
 * may name asks.
 *
 * Each admitted shape stands beside the refused one nearest to it, so a lowering that admitted
 * everything, or nothing, fails here.
 */
import { lowerComputedValue, type ComputedValueLowering } from '../../src/computed-value-lowering';
import { judgeContractExpressions } from '../../src/expression-validator';
import type { ValidatableEntity } from '../../src/expression-validator';

const read = (expression: string): { expression: string; strategy: 'read' } => ({ expression, strategy: 'read' });

const assets: ValidatableEntity = {
    name: 'assets',
    fields: [
        { name: 'name', type: 'string' },
        { name: 'price', type: 'currency' },
        { name: 'max_distance', type: 'number' },
        { name: 'listed_on', type: 'date' },
        { name: 'issuer_tax_id', type: 'string', personal: true },
        { name: 'label', type: 'string', compute: read('name') },
    ],
};
const holdings: ValidatableEntity = {
    name: 'holdings',
    fields: [
        { name: 'asset', type: 'reference', references: 'assets' },
        { name: 'units', type: 'number' },
        { name: 'cap', type: 'number' },
        { name: 'note', type: 'string' },
        { name: 'asset_name', type: 'string', compute: read('asset.name') },
        { name: 'asset_label', type: 'string', compute: read('asset.label') },
        { name: 'asset_price', type: 'currency', compute: read('asset.price') },
        { name: 'distance', type: 'number', compute: read('asset.max_distance') },
        { name: 'double_units', type: 'number', compute: read('units * 2') },
        { name: 'within_cap', type: 'boolean', compute: read('double_units <= cap') },
        { name: 'far', type: 'boolean', compute: read('distance > 0.25') },
        { name: 'order_count', type: 'number', compute: read('orders@holding.count()') },
        { name: 'active_order_count', type: 'number', compute: read('orders@holding.count(1, status == "active")') },
        { name: 'issuer', type: 'string', compute: read('asset.issuer_tax_id') },
        { name: 'cheap', type: 'boolean', compute: read('asset.price < asset.price') },
        { name: 'note_before', type: 'boolean', compute: read('note < "m"') },
        { name: 'listed_on_copy', type: 'date', compute: read('asset.listed_on') },
    ],
};
const orders: ValidatableEntity = {
    name: 'orders',
    fields: [
        { name: 'holding', type: 'reference', references: 'holdings' },
        { name: 'status', type: 'string' },
        { name: 'units', type: 'number' },
    ],
};
const all = [assets, holdings, orders];

const lowering = (field: string): ComputedValueLowering => lowerComputedValue(field, holdings, all);
const reasonOf = (field: string): string => {
    const l = lowering(field);
    if (l.kind !== 'refused') throw new Error(`${field} was admitted as ${l.kind}`);
    return l.reason;
};

describe('a read field that reads a stored value is a passthrough, of any type', () => {
    it.each([
        ['asset_name', [{ via: 'asset', target: 'assets' }], 'name'],
        // A currency compares, where it is stored, as the object it is: read byte for byte, so here too.
        ['asset_price', [{ via: 'asset', target: 'assets' }], 'price'],
        ['listed_on_copy', [{ via: 'asset', target: 'assets' }], 'listed_on'],
        // Through a read field of the target that is itself a passthrough.
        ['asset_label', [{ via: 'asset', target: 'assets' }], 'name'],
    ])('%s reads %j\'s %s', (field, hops, stored) => {
        expect(lowering(field)).toEqual({ kind: 'passthrough', hops, field: stored });
    });
});

describe('a read field that computes is lowered where SQL answers as the engine', () => {
    it('arithmetic over a stored number', () => {
        expect(lowering('double_units')).toMatchObject({ kind: 'computed', value: { op: 'arithmetic', reading: 'double' } });
    });

    it('a comparison over another read field of the row, inlined', () => {
        expect(lowering('within_cap')).toMatchObject({
            kind: 'computed',
            value: { op: 'order', reading: 'boolean', left: { op: 'arithmetic' } },
        });
    });

    it('a comparison over a navigated passthrough', () => {
        expect(lowering('far')).toMatchObject({
            kind: 'computed',
            value: { op: 'order', left: { op: 'navigate', via: 'asset', target: 'assets', value: { op: 'field', name: 'max_distance' } } },
        });
    });

    it('a reverse count, with and without a filter, as a correlated aggregate', () => {
        expect(lowering('order_count')).toMatchObject({ kind: 'computed', value: { op: 'aggregate', target: 'orders', rows: { kind: 'reverse', links: [{ field: 'holding' }] } } });
        expect(lowering('active_order_count')).toMatchObject({ kind: 'computed', value: { op: 'aggregate', aggregate: { fn: 'count', filter: { op: 'same' } } } });
    });
});

describe('what SQL cannot answer as the engine does is refused, saying why', () => {
    it('a personal value, read through a reference', () => {
        expect(reasonOf('issuer')).toMatch(/personal/);
    });

    it('a comparison of coded amounts', () => {
        expect(reasonOf('cheap')).toMatch(/amount stored with its unit/);
    });

    it('an order of text', () => {
        expect(reasonOf('note_before')).toMatch(/orders text/);
    });

    it('CONTROL — a stored field, asked as if computed, is its own passthrough', () => {
        expect(lowering('units')).toEqual({ kind: 'passthrough', hops: [], field: 'units' });
    });

    it('a field the entity does not declare', () => {
        expect(reasonOf('nope')).toMatch(/declares no field 'nope'/);
    });
});

describe('a display field computed when read is admitted where the database can compute it', () => {
    const judged = (displayField: string): readonly string[] => judgeContractExpressions(
        {
            entities: [
                { name: 'assets', fields: assets.fields },
                { name: 'holdings', fields: holdings.fields },
                { name: 'orders', fields: [...orders.fields.filter((f) => f.name !== 'holding'), { name: 'holding', references: 'holdings', display_field: displayField }] },
            ],
        },
        all,
        {},
    ).errors.filter((e) => e.includes('display_field'));

    it('a passthrough through one reference, as a person names a holding by its asset', () => {
        expect(judged('asset_name')).toEqual([]);
    });

    it('one SQL cannot compute is refused, saying why', () => {
        expect(judged('cheap')).toEqual([expect.stringMatching(/display_field 'cheap' on entity 'holdings' is computed when read.*amount stored with its unit/)]);
    });
});
