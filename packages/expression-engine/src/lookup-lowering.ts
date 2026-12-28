// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A lookup's aggregate as ONE reverse aggregation: `<reference>.<entity>@<back>.fn(value, filter)`
 * at an entity's checks, keyed on the record the written record's `<reference>` names, whose filter may
 * name values of the WRITTEN record through `written.<field>`.
 *
 * One lowering, asked by both sides, as `lowerWindowLimit` is: the publish judges it (a check's type pass),
 * and the runtime reads the plan it answers when a write is checked. A filter's written-only
 * sub-expression (`weekday(written.starts_at)`) is not SQL: the engine evaluates it against the written
 * record, where the zone rules live, and SQL compares the rows' stored columns with the value it binds.
 */

import type { AggregationNode, ExpressionAST } from '@zarel-ai/expression-core';
import { WRITTEN_ROOT } from '@zarel-ai/expression-core';
import { decideAggregationPush, type AggregationPushDecision, type AggregationPushRefusal, type ParameterTable } from './aggregation-push.js';
import { buildTypeScope } from './type-scope.js';
import { inferExpressionType, type ExpressionType } from './type-inference.js';
import type { ValidatableEntity } from './expression-validator.js';

/** A written-side value the engine evaluates against the written record and binds: `expression` reads its fields bare. */
export interface WrittenParameter {
    readonly index: number;
    readonly expression: ExpressionAST;
}

export type LookupLowering =
    | { readonly kind: 'refused'; readonly refusal: AggregationPushRefusal }
    | {
        readonly kind: 'push';
        readonly plan: Extract<AggregationPushDecision, { readonly kind: 'push' }>;
        readonly parameters: readonly WrittenParameter[];
        /** The type the lookup reads as — what a resolved value becomes before the check compiles. */
        readonly valueType: ExpressionType;
    };

type Side = 'written' | 'row' | 'constant';

const isWrittenMember = (n: ExpressionAST): boolean =>
    n.type === 'Member' && n.object.type === 'Identifier' && n.object.name === WRITTEN_ROOT;

/** The nodes a node is made of, for the classification walk. */
function childrenOf(node: ExpressionAST): readonly ExpressionAST[] {
    switch (node.type) {
    case 'Binary': case 'CalendarOp': return [node.left, node.right];
    case 'Unary': case 'TemporalText': return [node.operand];
    case 'Call': return node.args;
    case 'Conditional': return [node.test, node.consequent, node.alternate];
    default: return [];
    }
}

/** Which record a node reads: the written one, a counted row, or neither. A node reading both is a `row` node. */
function sideOf(node: ExpressionAST): Side {
    switch (node.type) {
    case 'Identifier': case 'Aggregation': return 'row';
    case 'Member': return isWrittenMember(node) ? 'written' : 'row';
    case 'Literal': case 'DateLiteral': case 'DatetimeLiteral': case 'TimeLiteral': case 'PeriodLiteral': return 'constant';
    default: {
        const sides = childrenOf(node).map(sideOf);
        if (sides.includes('row')) return 'row';
        return sides.includes('written') ? 'written' : 'constant';
    }
    }
}

/** `written.<field>` read bare, so the expression compiles against the written record's own context. */
export function stripWritten(node: ExpressionAST): ExpressionAST {
    switch (node.type) {
    case 'Member': return isWrittenMember(node) ? { type: 'Identifier', name: node.property } : node;
    case 'Binary': return { ...node, left: stripWritten(node.left), right: stripWritten(node.right) };
    case 'CalendarOp': return { ...node, left: stripWritten(node.left), right: stripWritten(node.right) };
    case 'Unary': return { ...node, operand: stripWritten(node.operand) };
    case 'TemporalText': return { ...node, operand: stripWritten(node.operand) };
    case 'Call': return { ...node, args: node.args.map(stripWritten) };
    case 'Conditional': return { ...node, test: stripWritten(node.test), consequent: stripWritten(node.consequent), alternate: stripWritten(node.alternate) };
    default: return node;
    }
}

/** The maximal written-only sub-expressions of `filter`, in document order. */
function writtenOnlyNodes(filter: ExpressionAST | undefined): ExpressionAST[] {
    if (filter === undefined) return [];
    if (sideOf(filter) === 'written') return [filter];
    return childrenOf(filter).flatMap(writtenOnlyNodes);
}

const READING: Readonly<Record<string, 'double' | 'instant' | 'text' | 'boolean'>> = {
    number: 'double', time: 'double', date: 'instant', string: 'text', boolean: 'boolean',
};

/**
 * Lower `agg` — a lookup, the type pass's REWRITTEN node — over the rows of its target, for a record of
 * `written`. `valueType` is the type the pass gave the whole aggregation.
 */
export function lowerLookup(
    agg: AggregationNode,
    valueType: ExpressionType,
    written: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): LookupLowering {
    const writtenScope = buildTypeScope(written, allEntities);
    const table = new Map<ExpressionAST, { index: number; reading: 'double' | 'instant' | 'text' | 'boolean' }>();
    const parameters: WrittenParameter[] = [];
    for (const node of writtenOnlyNodes(agg.filter)) {
        const expression = stripWritten(node);
        const type = inferExpressionType(expression, writtenScope);
        const reading = READING[type];
        if (reading === undefined) {
            return { kind: 'refused', refusal: { kind: 'not-sql-equivalent', node, cause: 'untyped', types: [type] } };
        }
        table.set(node, { index: parameters.length, reading });
        parameters.push({ index: parameters.length, expression });
    }
    const parametersTable: ParameterTable = table;
    const decision = decideAggregationPush(agg, written, allEntities, { written: writtenScope, parameters: parametersTable });
    if (decision.kind === 'refused') return { kind: 'refused', refusal: decision.refusal };
    return { kind: 'push', plan: decision, parameters, valueType };
}

/** Every lookup in a typed check expression, in document order. */
export function lookupsOf(ast: ExpressionAST): AggregationNode[] {
    if (ast.type === 'Aggregation') return ast.via !== undefined ? [ast] : [];
    return childrenOf(ast).flatMap(lookupsOf);
}
