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

import { flattenReference, parseExpression, rootOf, type ExpressionAST } from '@zarel-ai/expression-core';
import { recordReachOf } from '@zarel-ai/contract-model/field-types';
import { resolveAggregationSource } from './aggregation-target.js';
import type { ValidatableEntity, ValidatableField } from './expression-validator.js';

/**
 * Another record an expression reads, and the fields read of it: the rows a reference field of the record points at,
 * or the one record of a single-record entity read by its name (FR-010).
 */
export interface ReachedTarget {
    /** `reference`: keyed by the reference field. `single`: keyed by the entity's name, which `entity` repeats. */
    readonly kind: 'reference' | 'single';
    readonly entity: string;
    readonly fields: ReadonlySet<string>;
}

export interface ComputedReach {
    /** The fields of the expression's own record it reads. */
    readonly local: ReadonlySet<string>;
    /**
     * Per base the expression reads another record through, what it reads there: a reference field of its own record,
     * or a single-record entity's name. Holds no reverse aggregation: SQL reads those rows.
     */
    readonly targets: ReadonlyMap<string, ReachedTarget>;
    /** The first thing it reads of another record, as the author wrote it. */
    readonly crossing: string | undefined;
}

export function computedReachOf(
    ast: ExpressionAST,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): ComputedReach {
    const local = new Set<string>();
    const targets = new Map<string, { kind: ReachedTarget['kind']; entity: string; fields: Set<string> }>();
    let crossing: string | undefined;
    const crosses = (what: string): void => {
        crossing ??= what;
    };
    const reachedThrough = (base: string, kind: ReachedTarget['kind'], entity: string): Set<string> => {
        const existing = targets.get(base);
        if (existing) return existing.fields;
        const fields = new Set<string>();
        targets.set(base, { kind, entity, fields });
        return fields;
    };
    const reached = (field: ValidatableField): Set<string> => reachedThrough(field.name, 'reference', field.references ?? '');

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
            const [base, member] = path as [string, string];
            const root = rootOf({ entity: owner, catalog: allEntities, reachOf: recordReachOf }, base);
            if (root.kind === 'prior') {
                local.add(member);
                return;
            }
            if (root.kind === 'link') {
                crosses(path.join('.'));
                reached(root.field).add(member);
            } else if (root.kind === 'single') {
                // Another record, read by its entity's name: a stored copy of it would go stale at its next write.
                crosses(path.join('.'));
                reachedThrough(base, 'single', root.entity.name).add(member);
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
        case 'TemporalText':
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
