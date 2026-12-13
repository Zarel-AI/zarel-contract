// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Collection → target-entity resolution for aggregations.
 *
 * The SINGLE source for "which rows does this aggregation aggregate over?", shared by the
 * type-inference collection scope (`buildTypeScope.collectionScope`), the validator's
 * aggregation-dependency check, the SQL-pushdown strategy, the computed reach and the personal
 * read — so they cannot disagree.
 *
 * Two shapes:
 *  - forward (`items.sum(span)`): `collection` names a `reference[]` field of the owner, and only
 *    that: the evaluator keys a record's collections by the field's name, so any other name reads
 *    `null`. Target = that field's `references` entity.
 *  - back-ref (`apps@client.count()`): `backRef` is set; `collection` is the target
 *    ENTITY name directly.
 */
import type { AggregationNode } from '@zarel-ai/expression-core';
import type { ValidatableEntity, ValidatableField } from './expression-validator.js';

export type AggregationSource =
    | { readonly kind: 'forward'; readonly target: ValidatableEntity; readonly field: ValidatableField }
    | { readonly kind: 'reverse'; readonly target: ValidatableEntity; readonly backRef: string };

/** The `reference[]` field of `owner` a forward aggregation names, if it names one. */
export function collectionFieldOf(collection: string, owner: ValidatableEntity): ValidatableField | undefined {
    return owner.fields.find(f => f.type === 'reference[]' && f.name === collection);
}

export function resolveAggregationSource(
    agg: Pick<AggregationNode, 'collection' | 'backRef'>,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): AggregationSource | null {
    if (agg.backRef) {
        const target = allEntities.find(e => e.name === agg.collection);
        return target ? { kind: 'reverse', target, backRef: agg.backRef } : null;
    }
    const field = collectionFieldOf(agg.collection, owner);
    const target = field?.references === undefined ? undefined : allEntities.find(e => e.name === field.references);
    return field && target ? { kind: 'forward', target, field } : null;
}

export function resolveAggregationTarget(
    agg: Pick<AggregationNode, 'collection' | 'backRef'>,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): ValidatableEntity | null {
    return resolveAggregationSource(agg, owner, allEntities)?.target ?? null;
}
