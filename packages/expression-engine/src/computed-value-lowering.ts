// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Whether a read-strategy computed field can be evaluated by SQL for every row of its entity — the
 * single authority — and, when it can, the plan SQL evaluates. A list filters and orders by what
 * this admits, and every surface that tells a caller which fields a list may name asks the same
 * function, so the door and what it publishes cannot disagree.
 *
 * A read-strategy field is computed when a record is read and never stored. A filter over one used
 * to be compiled as a path into the stored `data`, matched no row, and answered 200 with nothing.
 * Admitting one means SQL answers what the expression engine answers for it, row by row, as the
 * aggregation push does (`aggregation-push.ts`, whose walk and readings this extends):
 *
 *   • a **passthrough** — the field's expression is a stored field of its own row, or of the one
 *     record a single `reference` names (`asset.name`), or another passthrough. SQL reads the stored
 *     JSON value itself, byte for byte, so its value is the engine's whatever its type: a list
 *     compares it exactly as it compares that field where it is stored.
 *   • a **computation** — anything else the aggregation push's walk admits, where an operand may also
 *     be a read-strategy field of the row (inlined), a navigation through one reference (evaluated on
 *     the target row) or an aggregation the push admits (a correlated aggregate). Its value carries
 *     the SQL reading its type decides; a shape only the engine computes, or one SQL answers
 *     differently, refuses.
 *
 * What is refused is refused with the reason, said to the caller: an empty page is not an answer.
 * Publish forbids a cycle among computed fields, which is what ends the recursion here.
 */
import { parseExpression, rootOf, type ExpressionAST, type AggregationNode } from '@zarel-ai/expression-core';
import { recordReachOf } from '@zarel-ai/contract-model/field-types';
import type { ValidatableEntity, ValidatableField } from './expression-validator.js';
import {
    decideAggregationPush,
    describeNode,
    explainAggregationPushRefusal,
    firstEngineOnlyOperand,
    lower,
    readingOf,
    rowReaderOf,
    type AggregationPushRefusal,
    type Lowered,
    type PushedValue,
    type RowReader,
    type SqlReading,
} from './aggregation-push.js';
import { buildTypeScope } from './type-scope.js';
import { analyzeTemporalExpression } from './type-inference.js';

/** One hop of a passthrough: the `reference` field read, and the entity it names. */
export interface ComputedValueHop {
    readonly via: string;
    readonly target: string;
}

/** How SQL evaluates a read-strategy computed field for every row, or why it cannot. */
export type ComputedValueLowering =
    /** The stored JSON value of `field`, read on the record the `hops` reach (none: the row itself). */
    | { readonly kind: 'passthrough'; readonly hops: readonly ComputedValueHop[]; readonly field: string }
    /** A computed value, read as `value.reading`. */
    | { readonly kind: 'computed'; readonly value: PushedValue }
    /** Why SQL cannot answer it, in the words a caller is told. */
    | { readonly kind: 'refused'; readonly reason: string };

/** The rewritten expression of a computed field, as the computed engine stores and evaluates it. */
function rewrittenExpressionOf(field: ValidatableField, entity: ValidatableEntity, allEntities: ReadonlyArray<ValidatableEntity>): ExpressionAST | null {
    if (field.compute === undefined) return null;
    try {
        return analyzeTemporalExpression(parseExpression(field.compute.expression), buildTypeScope(entity, allEntities), 'computed').ast;
    } catch {
        return null;
    }
}

const refused = (reason: string): ComputedValueLowering => ({ kind: 'refused', reason });

/**
 * Decide how SQL evaluates `fieldName`, a read-strategy computed field of `entity`, for every row of
 * it. `allEntities` is the tenant's catalog, so a navigation or an aggregation reaches its target.
 */
export function lowerComputedValue(
    fieldName: string,
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    /** The acting person's `users` record id as text, which an expression reading `actor` is evaluated with. Absent, one that reads `actor` is refused. */
    actor?: string,
): ComputedValueLowering {
    return lowerField(fieldName, entity, allEntities, new Set(), actor);
}

function lowerField(
    fieldName: string,
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    walking: ReadonlySet<string>,
    actor: string | undefined,
): ComputedValueLowering {
    const key = `${entity.name}.${fieldName}`;
    // Publish refuses a cycle; this keeps a catalog it never judged from recursing for ever.
    if (walking.has(key)) return refused(`it is computed from itself, through '${key}'`);
    const field = entity.fields.find((f) => f.name === fieldName);
    if (field === undefined) return refused(`'${entity.name}' declares no field '${fieldName}'`);
    const reader = { ...rowReaderOf(entity, allEntities), ...(actor === undefined ? {} : { actor }) };
    if (reader.sealed(fieldName)) return refused('it is personal, and its value is sealed where SQL cannot read it');
    if (field.compute?.strategy !== 'read') {
        return { kind: 'passthrough', hops: [], field: fieldName };
    }
    const ast = rewrittenExpressionOf(field, entity, allEntities);
    if (ast === null) return refused('its expression does not compile');
    const next = new Set(walking).add(key);

    const passthrough = passthroughOf(ast, entity, allEntities, next, actor);
    if (passthrough !== null) return passthrough;

    const engineOnly = firstEngineOnlyOperand(ast, reader.typeAt);
    if (engineOnly) return refused(explainAggregationPushRefusal({ kind: 'engine-only', ...engineOnly }, entity.name));
    const lowered = lower(ast, withBeyondTheRow(reader, entity, allEntities, next, actor));
    if (lowered.kind === 'refused') return refused(explainRefusal(lowered.refusal, entity.name));
    return { kind: 'computed', value: lowered.value };
}

/**
 * The passthrough `ast` is, or `null` when it computes something: a stored field of the row, a
 * read field of the row that is itself a passthrough, or `ref.field` through one `reference` where
 * `field` is one of those on the target. A refusal on the way is a refusal of the whole field.
 */
function passthroughOf(
    ast: ExpressionAST,
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    walking: ReadonlySet<string>,
    actor: string | undefined,
): ComputedValueLowering | null {
    if (ast.type === 'Identifier') {
        const lowered = lowerField(ast.name, entity, allEntities, walking, actor);
        return lowered.kind === 'computed' ? null : lowered;
    }
    if (ast.type !== 'Member' || ast.object.type !== 'Identifier') return null;
    const hop = hopOf(ast.object.name, entity, allEntities);
    if (typeof hop === 'string') return refused(hop);
    const onTarget = lowerField(ast.property, hop.entity, allEntities, walking, actor);
    if (onTarget.kind !== 'passthrough') return onTarget.kind === 'refused' ? onTarget : null;
    return { kind: 'passthrough', hops: [{ via: ast.object.name, target: hop.entity.name }, ...onTarget.hops], field: onTarget.field };
}

/** The entity a single `reference` field of `entity` names, or why it names none SQL can follow. */
function hopOf(via: string, entity: ValidatableEntity, allEntities: ReadonlyArray<ValidatableEntity>): { entity: ValidatableEntity } | string {
    const root = rootOf({ entity, catalog: allEntities, reachOf: recordReachOf }, via);
    if (root.kind === 'single') return `'${via}' is a single-record entity read by its name, which this lowering does not join`;
    if (root.kind !== 'link' && root.kind !== 'own') return `'${entity.name}' declares no field '${via}'`;
    const ref = root.field;
    if (ref.type !== 'reference') return `'${via}' is not a single reference, so it names no one record to read`;
    if (ref.compute !== undefined) return `'${via}' is computed, so SQL holds no record id in it to follow`;
    return root.kind === 'link' && root.target !== undefined ? { entity: root.target } : `'${via}' names no entity of this tenant`;
}

/** `reader`, extended with what a computed field reads beyond its row's stored fields. */
function withBeyondTheRow(
    reader: RowReader,
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    walking: ReadonlySet<string>,
    actor: string | undefined,
): RowReader {
    const asOperand = (lowering: ComputedValueLowering, node: ExpressionAST, typeAt: RowReader['typeAt'], on: ValidatableEntity): Lowered => {
        if (lowering.kind === 'refused') return { kind: 'refused', refusal: { kind: 'beyond-the-row', node, reason: lowering.reason } };
        if (lowering.kind === 'computed') return { kind: 'lowered', value: lowering.value };
        // A passthrough used as an operand is read as its type decides, the way a stored field is.
        // A stored reference to `users` at the end of the hops holds a record id, which SQL reads as the text it is, as on the row itself.
        // `on` is the entity the operand is read on; its passthrough's own hops lead on from it.
        const leaf = lowering.hops.reduce<ValidatableEntity | undefined>((from, hop) => allEntities.find((e) => e.name === hop.target) ?? from, on);
        const personReference = leaf !== undefined && rowReaderOf(leaf, allEntities).personReference(lowering.field);
        const reading: SqlReading | null = personReference ? 'text' : readingOf(typeAt(node));
        if (reading === null) return { kind: 'refused', refusal: { kind: 'not-sql-equivalent', node, cause: 'untyped', types: [typeAt(node)] } };
        return { kind: 'lowered', value: passthroughValue(lowering, reading) };
    };
    return {
        ...reader,
        beyondTheRow: {
            readField: (node) => asOperand(lowerField(node.name, entity, allEntities, walking, actor), node, reader.typeAt, entity),
            member: (node): Lowered => {
                if (node.object.type !== 'Identifier') return { kind: 'refused', refusal: { kind: 'not-per-row-sql', node } };
                const hop = hopOf(node.object.name, entity, allEntities);
                if (typeof hop === 'string') return { kind: 'refused', refusal: { kind: 'beyond-the-row', node, reason: hop } };
                const onTarget = lowerField(node.property, hop.entity, allEntities, walking, actor);
                const operand = asOperand(onTarget, node, reader.typeAt, hop.entity);
                if (operand.kind === 'refused') return operand;
                return {
                    kind: 'lowered',
                    value: { op: 'navigate', via: node.object.name, target: hop.entity.name, value: operand.value, reading: operand.value.reading },
                };
            },
            aggregation: (node: AggregationNode): Lowered => {
                const decision = decideAggregationPush(node, entity, allEntities);
                if (decision.kind === 'refused') return { kind: 'refused', refusal: decision.refusal };
                // A date-valued minimum or maximum is re-serialized by the engine, which a list's
                // comparison of a computed value does not do: only a number is read here.
                if (decision.aggregate.resultType !== 'number') {
                    return { kind: 'refused', refusal: { kind: 'beyond-the-row', node, reason: `${node.collection}.${node.fn}() is a date, which only the engine re-serializes` } };
                }
                return {
                    kind: 'lowered',
                    value: { op: 'aggregate', target: decision.target.name, rows: decision.rows, aggregate: decision.aggregate, reading: 'double' },
                };
            },
        },
    };
}

/** A passthrough read as an operand: the stored value at the end of its hops, under `reading`. */
function passthroughValue(lowering: Extract<ComputedValueLowering, { kind: 'passthrough' }>, reading: SqlReading): PushedValue {
    const leaf: PushedValue = { op: 'field', name: lowering.field, reading };
    return lowering.hops.reduceRight<PushedValue>((value, hop) => ({ op: 'navigate', via: hop.via, target: hop.target, value, reading }), leaf);
}

/** The reason a refusal on the way gives, in a caller's words. */
function explainRefusal(refusal: AggregationPushRefusal, entityName: string): string {
    if (refusal.kind === 'not-per-row-sql') return `its ${describeNode(refusal.node)} is not one SQL evaluates for every row`;
    return explainAggregationPushRefusal(refusal, entityName);
}
