// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A window limit's aggregate as ONE reverse aggregation: `<entity>@<over>.<fn>(<field>,
 * <where>)` over the entity that declares the limit, keyed on its `over` reference.
 *
 * One lowering, asked by both sides of the limit: the publish judges it (`windowLimitErrors`), and
 * the runtime emits the SQL of the plan it answers when a write is checked against it. Built twice,
 * the aggregate the publish admitted and the one a write reads could differ.
 */

import { parseLimitAggregate } from '@zarel-ai/contract-model/parser/entity-schemas.js';
import type { AggregationNode } from '@zarel-ai/expression-core';
import { parseExpression } from '@zarel-ai/expression-core';
import { decideAggregationPush, type AggregationPushDecision, type AggregationPushRefusal } from './aggregation-push.js';
import type { DocWindowLimit } from './expression-site-table.js';
import { buildTypeScope } from './type-scope.js';
import { analyzeTemporalExpression, type ExpressionType } from './type-inference.js';
import type { ValidatableEntity } from './expression-validator.js';

/** What {@link lowerWindowLimit} answers. */
export type WindowLimitLowering =
    /** `aggregate` spells neither `count()` nor `sum(<field>)`. */
    | { readonly kind: 'unspelled' }
    /** The aggregation does not type. */
    | { readonly kind: 'untyped'; readonly errors: readonly string[] }
    /** It types, and is not one SQL aggregate. */
    | { readonly kind: 'refused'; readonly refusal: AggregationPushRefusal }
    /** It is one SQL aggregate, and does not yield a number. */
    | { readonly kind: 'not_a_number'; readonly type: ExpressionType }
    /** The plan the SQL emitter compiles. */
    | { readonly kind: 'push'; readonly plan: Extract<AggregationPushDecision, { readonly kind: 'push' }> };

/**
 * Lower `limit`, declared on `owner`, to its SQL aggregate over the rows of `owner` whose `over`
 * names one record. Its `where` is the aggregation's filter, read over each counted row, and typed
 * through the same pass a check's expression is (`check`, the clock's surface). A `where` that does
 * not parse throws, as `parseExpression` does: the publish judges it before asking this, so at
 * run time it is a stored declaration the publish already parsed.
 */
export function lowerWindowLimit(
    limit: Pick<DocWindowLimit, 'over' | 'aggregate' | 'where'>,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): WindowLimitLowering {
    const aggregate = parseLimitAggregate(limit.aggregate);
    if (aggregate === null) return { kind: 'unspelled' };
    const node: AggregationNode = {
        type: 'Aggregation',
        collection: owner.name,
        fn: aggregate.fn,
        ...(aggregate.fn === 'sum' ? { expression: { type: 'Identifier', name: aggregate.field } } : {}),
        ...(limit.where !== undefined ? { filter: parseExpression(limit.where) } : {}),
        backRef: limit.over,
    };
    const typed = analyzeTemporalExpression(node, buildTypeScope(owner, allEntities), 'check');
    if (typed.errors.length > 0) return { kind: 'untyped', errors: typed.errors };
    // The type pass rewrites an aggregation into an aggregation; anything else is a fault of it.
    if (typed.ast.type !== 'Aggregation') return { kind: 'untyped', errors: [`the aggregation typed as a '${typed.ast.type}'`] };
    const decision = decideAggregationPush(typed.ast, owner, allEntities);
    if (decision.kind === 'refused') return { kind: 'refused', refusal: decision.refusal };
    if (typed.type !== 'number') return { kind: 'not_a_number', type: typed.type };
    return { kind: 'push', plan: decision };
}
