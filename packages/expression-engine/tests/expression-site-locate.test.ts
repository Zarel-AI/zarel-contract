// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What the `computed` and `binding.assert` rows LOCATE, field by field.
 *
 * Both rows used to `filter` on a field's expression and then re-read it through a non-null
 * assertion in the `map`. They now read it once and narrow it, so these clauses pin what that read
 * FEEDS: every located expression is the one declared on the field its `where` names, a field
 * without one is skipped and not the end of the walk, and an empty `assert` is skipped as the
 * `filter`'s truthiness test skipped it. Each skipped field sits BETWEEN two located ones, so a skip
 * rewritten as "stop here" answers differently.
 *
 * `computed` is walked by `validateAllComputedFields`, not through this row, so no validator clause
 * can see what its `locate` yields. This file is the only place that does.
 */

import { profileFor } from '@zarel-ai/expression-core';
import { EXPRESSION_SITE_TABLE, type ContractDocument, type ExpressionSiteRow } from '../src/expression-site-table';

function row(site: ExpressionSiteRow['site']): ExpressionSiteRow {
    const found = EXPRESSION_SITE_TABLE.find((r) => r.site === site);
    if (found === undefined) throw new Error(`no '${site}' row in EXPRESSION_SITE_TABLE`);
    return found;
}

const contract: ContractDocument = {
    entities: [
        {
            name: 'orders',
            fields: [
                { name: 'total', compute: { expression: 'price * qty' }, binding: { assert: 'value >= 0' } },
                { name: 'note' },
                { name: 'qty', binding: { min: 1 } },
                { name: 'code', binding: { assert: '' } },
                { name: 'price', compute: { expression: 'base + tax' }, binding: { assert: 'value > 0' } },
            ],
        },
        { name: 'empty', fields: [{ name: 'label' }] },
        {
            name: 'items',
            fields: [
                { name: 'weight', binding: { assert: 'value < 100' } },
            ],
        },
    ],
};

describe('EXPRESSION_SITE_TABLE — what `computed` and `binding.assert` locate', () => {
    it('computed: each computed field\'s own expression, in declaration order, skipping the rest', () => {
        expect(row('computed').locate(contract)).toEqual([
            {
                expression: 'price * qty',
                entityName: 'orders',
                where: 'Field \'total\' on \'orders\'',
                profile: profileFor('computed'),
                expects: 'declared-field-type',
            },
            {
                expression: 'base + tax',
                entityName: 'orders',
                where: 'Field \'price\' on \'orders\'',
                profile: profileFor('computed'),
                expects: 'declared-field-type',
            },
        ]);
    });

    it('binding.assert: each field\'s own assert, skipping a binding without one and an empty one', () => {
        expect(row('binding.assert').locate(contract)).toEqual([
            {
                expression: 'value >= 0',
                entityName: 'orders',
                where: 'Constraint on \'orders.total\'',
                profile: profileFor('binding.assert'),
                expects: 'boolean',
                // `value` at this site IS this field's proposed value, so it carries its type.
                valueFieldName: 'total',
            },
            {
                expression: 'value > 0',
                entityName: 'orders',
                where: 'Constraint on \'orders.price\'',
                profile: profileFor('binding.assert'),
                expects: 'boolean',
                // `value` at this site IS this field's proposed value, so it carries its type.
                valueFieldName: 'price',
            },
            {
                expression: 'value < 100',
                entityName: 'items',
                where: 'Constraint on \'items.weight\'',
                profile: profileFor('binding.assert'),
                expects: 'boolean',
                // `value` at this site IS this field's proposed value, so it carries its type.
                valueFieldName: 'weight',
            },
        ]);
    });
});
