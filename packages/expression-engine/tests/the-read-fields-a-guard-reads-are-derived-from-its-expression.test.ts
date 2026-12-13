// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Which read-strategy computed fields of a record a held guard's expression reads, directly or through another
 * computed field. A stored (`write`) field, a path through a reference and a collection's rows are not among them.
 */
import { readFieldsReadBy } from '../src/read-fields-read';

const ORDERS = {
    fields: [
        { name: 'status', compute: undefined },
        { name: 'large_order_units', compute: undefined },
        { name: 'unit_count', compute: { expression: 'order_items@order.sum(quantity)', strategy: 'read' } },
        { name: 'is_large', compute: { expression: 'unit_count > large_order_units', strategy: 'read' } },
        { name: 'stored_total', compute: { expression: 'unit_count * 2', strategy: 'write' } },
    ],
};

describe('readFieldsReadBy', () => {
    it('names a read field the expression reads', () => {
        expect(readFieldsReadBy('unit_count > large_order_units', ORDERS)).toEqual(['unit_count']);
    });

    it('follows a read field into the read fields it reads', () => {
        expect(readFieldsReadBy('is_large', ORDERS)).toEqual(['is_large', 'unit_count']);
    });

    it('names no stored field, and nothing a stored field reads', () => {
        expect(readFieldsReadBy('stored_total > 3', ORDERS)).toEqual([]);
    });

    it('names no field when the expression reads only stored values', () => {
        expect(readFieldsReadBy('status == "placed"', ORDERS)).toEqual([]);
    });

    it('reads nothing of an expression that does not parse', () => {
        expect(readFieldsReadBy('unit_count >', ORDERS)).toEqual([]);
    });
});
