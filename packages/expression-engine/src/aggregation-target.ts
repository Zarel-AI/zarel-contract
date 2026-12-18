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
 *    ENTITY name directly. `backRef` is a path of links (`lines@order.account.count()`), resolved
 *    by {@link resolveBackChain}.
 */
import { backRefLinks, type AggregationNode } from '@zarel-ai/expression-core';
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

/** One link of a reverse aggregation's path: `field` of the entity `source`, a stored reference to `pointsAt`. */
export interface BackLink {
    readonly source: ValidatableEntity;
    readonly field: ValidatableField;
    readonly pointsAt: string;
}

/** Why a link cannot be found by the references records store. */
export type BackLinkRefusal = 'not-a-reference' | 'names-no-entity' | 'unknown-entity' | 'not-stored' | 'sealed';

export type BackChain =
    | { readonly kind: 'chain'; readonly links: readonly [BackLink, ...BackLink[]] }
    /** The first link that is none: `field` of `source`, named as the author wrote it (it may not exist). */
    | { readonly kind: 'refused'; readonly source: ValidatableEntity; readonly field: string; readonly reason: BackLinkRefusal };

/**
 * The links a reverse aggregation's `backRef` path follows from its rows' entity `target`: each one
 * a STORED, SCALAR `reference` — SQL finds the rows pointing back by the references records store,
 * so a field that is no reference (or a `reference[]`), one computed when a record is read, one
 * sealed outside `data` or one naming no entity would find none. The last link's `pointsAt` is the
 * entity the path ends at; whether that is the owner is the caller's to judge.
 */
export function resolveBackChain(target: ValidatableEntity, backRef: string, allEntities: ReadonlyArray<ValidatableEntity>): BackChain {
    const links: BackLink[] = [];
    let source = target;
    const names = backRefLinks(backRef);
    for (const [i, name] of names.entries()) {
        const field = source.fields.find(f => f.name === name);
        const refused = (reason: BackLinkRefusal): BackChain => ({ kind: 'refused', source, field: name, reason });
        if (field === undefined || field.type !== 'reference') return refused('not-a-reference');
        if (field.references === undefined) return refused('names-no-entity');
        if (field.compute?.strategy === 'read') return refused('not-stored');
        if (field.personal === true) return refused('sealed');
        links.push({ source, field, pointsAt: field.references });
        // Only a link another follows needs its entity: the last one's is the owner, which the caller judges.
        if (i < names.length - 1) {
            const next = allEntities.find(e => e.name === field.references);
            if (next === undefined) return refused('unknown-entity');
            source = next;
        }
    }
    return { kind: 'chain', links: links as [BackLink, ...BackLink[]] };
}
