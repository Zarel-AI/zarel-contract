// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Where a computed expression reads: its own record's fields, and each other record it navigates or
 * aggregates. Publish asks it to refuse a stored copy of another record's value, and the
 * evaluator asks it which computed fields of a referenced record to complete first.
 *
 * It walks as the evaluator reads (`createRecordContext`): inside an aggregation a bare name is the
 * aggregated row's, while a path and a nested aggregation are still resolved against the record that
 * owns the expression.
 */

import { flattenReference, PERSISTED_BASE, parseExpression, type ExpressionAST } from '@zarel-ai/expression-core';
import { resolveAggregationSource } from './aggregation-target.js';
import type { ValidatableEntity, ValidatableField } from './expression-validator.js';

/** A reference field of the record, the entity it points at, and the fields read of those rows. */
export interface ReachedTarget {
    readonly entity: string;
    readonly fields: ReadonlySet<string>;
}

export interface ComputedReach {
    /** The fields of the expression's own record it reads. */
    readonly local: ReadonlySet<string>;
    /** Per reference field of its own record, what it reads through that field. Holds no reverse aggregation: SQL reads those rows. */
    readonly targets: ReadonlyMap<string, ReachedTarget>;
    /** The first thing it reads of another record, as the author wrote it. */
    readonly crossing: string | undefined;
}

const isReference = (field: ValidatableField): boolean => field.type === 'reference' || field.type === 'reference[]';

export function computedReachOf(
    ast: ExpressionAST,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): ComputedReach {
    const local = new Set<string>();
    const targets = new Map<string, { entity: string; fields: Set<string> }>();
    let crossing: string | undefined;
    const crosses = (what: string): void => {
        crossing ??= what;
    };
    const reached = (field: ValidatableField): Set<string> => {
        const existing = targets.get(field.name);
        if (existing) return existing.fields;
        const fields = new Set<string>();
        targets.set(field.name, { entity: field.references ?? '', fields });
        return fields;
    };

    const walk = (node: ExpressionAST, rows: Set<string>): void => {
        switch (node.type) {
        case 'Identifier':
            rows.add(node.name);
            return;
        case 'Member': {
            const path = flattenReference(node)?.split('.');
            if (!path) {
                walk(node.object, rows);
                return;
            }
            const [base, member] = path;
            if (base === PERSISTED_BASE) {
                local.add(member);
                return;
            }
            const field = owner.fields.find(f => f.name === base);
            if (field && isReference(field)) {
                crosses(path.join('.'));
                reached(field).add(member);
            } else {
                // Refused by the reference pass of the same publish; counted as local so it is one complaint.
                local.add(base);
            }
            return;
        }
        case 'Binary':
        case 'CalendarOp':
            walk(node.left, rows);
            walk(node.right, rows);
            return;
        case 'Unary':
            walk(node.operand, rows);
            return;
        case 'Aggregation': {
            crosses(node.backRef === undefined ? node.collection : `${node.collection}@${node.backRef}`);
            const source = resolveAggregationSource(node, owner, allEntities);
            const within = source?.kind === 'forward' ? reached(source.field) : new Set<string>();
            if (node.expression) walk(node.expression, within);
            if (node.filter) walk(node.filter, within);
            return;
        }
        case 'Call':
            for (const arg of node.args) walk(arg, rows);
            return;
        case 'Conditional':
            walk(node.test, rows);
            walk(node.consequent, rows);
            walk(node.alternate, rows);
            return;
        case 'Literal':
        case 'DateLiteral':
        case 'DatetimeLiteral':
        case 'TimeLiteral':
        case 'PeriodLiteral':
            return;
        default: {
            // A node kind added to the grammar is judged here before it is admitted.
            const unjudged: never = node;
            throw new Error(`computedReachOf: a node kind it does not walk: ${JSON.stringify(unjudged)}`);
        }
        }
    };
    walk(ast, local);
    return { local, targets, crossing };
}

/**
 * What a stored computed field reads of another record, directly or through a read-strategy field of
 * its own record, or `undefined`. A copy of its own record's values is rewritten by the only write that
 * can change them; a copy of another record's has nothing that keeps it true.
 */
export function storedFieldCrossingOf(
    field: ValidatableField,
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): { readonly crossing: string; readonly through?: string } | undefined {
    const visited = new Set<string>([field.name]);
    const crossingOf = (current: ValidatableField): { readonly crossing: string; readonly through?: string } | undefined => {
        if (!current.compute) return undefined;
        let ast: ExpressionAST;
        try {
            ast = parseExpression(current.compute.expression);
        } catch {
            return undefined; // the syntax pass reports it
        }
        const reach = computedReachOf(ast, entity, allEntities);
        if (reach.crossing !== undefined) return current === field ? { crossing: reach.crossing } : { crossing: reach.crossing, through: current.name };
        for (const name of reach.local) {
            if (visited.has(name)) continue;
            visited.add(name);
            const own = entity.fields.find(f => f.name === name);
            // A sibling `write` field is judged on its own, and refused there.
            if (own?.compute?.strategy !== 'read') continue;
            const found = crossingOf(own);
            if (found) return found;
        }
        return undefined;
    };
    return crossingOf(field);
}
