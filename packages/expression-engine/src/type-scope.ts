// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The entity-aware `TypeScope` — how an expression's field references and collections type
 * against the entity catalog. Its own module because three readers need it and one of them,
 * the SQL-push authority (`aggregation-push.ts`), is itself read by the validator: kept in the
 * validator, the two would import each other.
 */
import { memberTypeOf } from '@zarel-ai/contract-model/field-types';
import { ACTOR_BASE, ACTOR_PRESENT_MEMBER, ACTOR_ROLES_MEMBER, CHECK_ACTOR_MEMBERS, PERSISTED_BASE, WRITTEN_ROOT } from '@zarel-ai/expression-core';
import type { ExpressionAST, IdentifierNode, MemberNode } from '@zarel-ai/expression-core';
import { fieldTypeToExpressionType, STRING_SET, type TypeScope, type ExpressionType } from './type-inference.js';
import { resolveAggregationTarget } from './aggregation-target.js';
import type { ValidatableEntity, ValidatableField } from './expression-validator.js';

/**
 * Build the `TypeScope` for `entity`: leaf/navigation resolution over its fields +
 * a `collectionScope` that resolves an aggregation's target entity (via the single
 * `resolveAggregationTarget`) and returns that entity's `TypeScope` — recursive, so
 * a nested aggregation's inner scope is another `TypeScope`.
 */
export function buildTypeScope(
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    written?: TypeScope,
): TypeScope {
    const fieldMap = new Map(entity.fields.map(f => [f.name, f]));
    const self: TypeScope = {
        resolve(node: IdentifierNode | MemberNode): ExpressionType {
            // Inside a lookup's filter `written.<field>` is a field of the WRITTEN record, not of the rows counted.
            if (written !== undefined && node.type === 'Member' && node.object.type === 'Identifier'
                && node.object.name === WRITTEN_ROOT) {
                return written.resolve({ type: 'Identifier', name: node.property });
            }
            if (node.type === 'Identifier') {
                const f = fieldMap.get(node.name);
                // The acting person, a `users` record id as a reference to `users` holds one; `actor` is reserved, so no field shadows it.
                if (f === undefined && node.name === ACTOR_BASE) return 'string';
                return f ? fieldTypeToExpressionType(f.type) : 'unknown';
            }
            return resolveNavigationType(node, entity, allEntities);
        },
        collectionScope(agg): TypeScope | null {
            const target = resolveAggregationTarget(agg, entity, allEntities);
            return target ? buildTypeScope(target, allEntities, agg.via !== undefined ? (written ?? self) : undefined) : null;
        },
    };
    return self;
}

/** The type of a member of `value`, as the field type's own schema declares it. */
function memberExpressionType(value: ValidatableField, member: string): ExpressionType {
    const held = memberTypeOf(value.type, member);
    return held === undefined ? 'unknown' : fieldTypeToExpressionType(held);
}

/**
 * Resolve a navigation member path (`ref.field`, `a.b.c`) to its expression type by
 * walking reference fields through their target entities. Returns `unknown` when any
 * hop is not a reachable reference — so an unresolved path never fabricates a temporal
 * type error.
 */
function resolveNavigationType(
    node: MemberNode,
    owningEntity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): ExpressionType {
    const path: string[] = [node.property];
    let current: ExpressionAST = node.object;
    while (current.type === 'Member') {
        path.unshift(current.property);
        current = current.object;
    }
    if (current.type !== 'Identifier') return 'unknown';
    path.unshift(current.name);

    // `persisted` is the SAME record before the write, not a reference hop — so it
    // never survives the walk below (no field is named `persisted`) and used to fall
    // straight to `unknown`. That is not benign: date-literal promotion is
    // SIBLING-GATED on the resolved type, while `eval-context` canonicalizes the
    // prior record through the SAME conversion as the payload, so an untyped
    // `persisted.<date>` compares epoch ms against an un-promoted ISO string and
    // silently returns the wrong verdict.
    //
    // A reference it holds is an id, because the runtime accessor hands back the prior record and
    // hydrates nothing further, so what it reads is a field of the owning entity or a member of its value.
    // `actor.<member>` is who makes the write: every member is a string, as an external
    // tool's guard types it. `actor` is a reserved word, so no field is ever walked under the name.
    if (path[0] === ACTOR_BASE) {
        if (path.length !== 2 || !(CHECK_ACTOR_MEMBERS as ReadonlyArray<string>).includes(path[1] as string)) return 'unknown';
        return path[1] === ACTOR_PRESENT_MEMBER ? 'boolean' : path[1] === ACTOR_ROLES_MEMBER ? STRING_SET : 'string';
    }

    if (path[0] === PERSISTED_BASE) {
        const field = owningEntity.fields.find(f => f.name === path[1]);
        if (!field) return 'unknown';
        if (path.length === 2) return fieldTypeToExpressionType(field.type);
        return path.length === 3 ? memberExpressionType(field, path[2] as string) : 'unknown';
    }

    let fields: ReadonlyArray<ValidatableField> = owningEntity.fields;
    for (let i = 0; i < path.length; i++) {
        const field = fields.find(f => f.name === path[i]);
        if (!field) return 'unknown';
        if (i === path.length - 1) return fieldTypeToExpressionType(field.type);
        if (i === path.length - 2 && i > 0) return memberExpressionType(field, path[i + 1] as string);
        if (field.type !== 'reference' && field.type !== 'reference[]') return 'unknown';
        const target = allEntities.find(e => e.name === field.references);
        if (!target) return 'unknown';
        fields = target.fields;
    }
    return 'unknown';
}
