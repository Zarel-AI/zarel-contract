// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Which `personal` field an expression reads (ADR-0153 D1, Amendment 1 D1).
 *
 * A `personal` value is sealed under its subject's key, so a value the platform derives from one and
 * keeps — a stored computed field, a refused check's rendered `details` — is a plaintext copy no
 * erasure reaches. Both are judged here, over the expression's own tree, resolving each name where
 * the evaluator does: a local field, a navigation through a reference field and on to what that field reads,
 * `persisted.<field>` (the same record before the write), and an aggregation's value and filter,
 * whose bare names are the aggregated rows' fields and whose paths are still the owner's. A read-strategy computed
 * field is not stored, so it passes on what its own expression reads, and is followed; a
 * write-strategy one that is not `personal` holds no `personal` value, because publish refuses it
 * one, and is not.
 */

import { ACTOR_BASE, ACTOR_NAME_MEMBER, WRITTEN_ROOT, backRefLinks, flattenReference, parseExpression, rootOf } from '@zarel-ai/expression-core';
import { recordReachOf } from '@zarel-ai/contract-model/field-types';
import type { ExpressionAST } from '@zarel-ai/expression-core';
import { isPersonNameField } from '@zarel-ai/core';
import { resolveAggregationSource } from './aggregation-target.js';
import type { ValidatableEntity, ValidatableField } from './expression-validator.js';

/**
 * What an expression reads that may be `personal`: a `personal` field, or a hop the catalog cannot
 * follow — a reference to an entity it does not hold, an aggregation it cannot resolve — which a
 * reader that must not render a `personal` value treats as one.
 */
export type PersonalRead = { readonly kind: 'personal'; readonly entity: string; readonly field: string } | UnresolvedRead;

/** A hop an expression walk could not follow. */
export type UnresolvedRead =
    | {
        readonly kind: 'unresolved';
        readonly entity: string;
        readonly path: string;
    };

/** The first `PersonalRead` of an expression over one entity, or `undefined` when it reads none. */
export type PersonalReadJudge = (ast: ExpressionAST) => PersonalRead | undefined;

/** Judge expressions over `entity`, against the catalog that holds the entities it can reach. */
export function personalReadOf(entity: ValidatableEntity, allEntities: ReadonlyArray<ValidatableEntity>): PersonalReadJudge {
    return fieldReadJudge(entity, allEntities, (field, owner) => (
        field.personal === true ? { kind: 'personal', entity: owner.name, field: field.name } : undefined
    ), { kind: 'personal', entity: ACTOR_BASE, field: ACTOR_NAME_MEMBER });
}

/**
 * The first field an expression reads that `found` answers for, resolving each name where the
 * evaluator does and following a read-strategy computation into what it reads. `personalReadOf` asks
 * it which field is `personal`; a dry run asks it which field a past contract did not declare.
 */
export function fieldReadJudge<Found>(
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    found: FieldFinder<Found>,
    actorName?: Found,
): (ast: ExpressionAST) => Found | UnresolvedRead | undefined {
    return (ast) => firstRead(ast, { rows: entity, owner: entity }, { allEntities, visited: new Set(), found, stopAtUnresolved: true, ...(actorName === undefined ? {} : { actorName }) });
}

/** What a caller of {@link visitFieldReads} asks of the walk beyond the fields themselves. */
export interface FieldReadVisit {
    /** Told each hop the walk could not follow. */
    readonly unresolved?: (read: UnresolvedRead) => void;
    /** Told when the expression reads the actor's name, which no field of its catalog holds. */
    readonly actorName?: () => void;
    /** Stop at a read-strategy computation instead of following it, for a caller that judges each field whole. */
    readonly stopAtComputed?: boolean;
    /**
     * Count the field an aggregation goes through as read, unless it is a `count()` with no filter, which
     * reads no value. For a caller asking what an answer comes from, which a value through a hidden relation
     * does; a caller asking what SQL or a check reads asks only of the rows.
     */
    readonly readsCollections?: boolean;
}

/**
 * Every stored field an expression reads, each given to `visit` with the entity that declares it. A
 * hop it cannot follow costs only that hop: the rest of the expression is still walked.
 */
export function visitFieldReads(
    ast: ExpressionAST,
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    visit: (field: ValidatableField, declaring: ValidatableEntity) => void,
    also: FieldReadVisit = {},
): void {
    firstRead(ast, { rows: entity, owner: entity }, {
        allEntities,
        visited: new Set(),
        found: (field, declaring) => { visit(field, declaring); return undefined; },
        stopAtUnresolved: false,
        also,
    });
}

/** What a walk stops at: a field and the entity that declares it, or nothing to keep walking. */
export type FieldFinder<Found> = (field: ValidatableField, entity: ValidatableEntity) => Found | undefined;

interface Walk<Found> {
    readonly allEntities: ReadonlyArray<ValidatableEntity>;
    readonly visited: Set<string>;
    readonly found: FieldFinder<Found>;
    /** `false` walks past a hop it cannot follow, for a caller collecting every read rather than judging the first. */
    readonly stopAtUnresolved: boolean;
    /** What reading the actor's name answers: a walk asking what no field declares has nothing to say of it. */
    readonly actorName?: Found;
    readonly also?: FieldReadVisit;
}

/**
 * The judge of what a row no erasure reaches may keep: {@link personalReadOf}, and a person's name beside
 * a `personal` field. The name is no `personal` value, so publish lets a computation read it and only
 * what is kept is judged on it (ADR-0153 Amendment 14). So a stored computation can hold one too, and each is
 * followed here as a read-strategy one is.
 */
export function keptReadOf(entity: ValidatableEntity, allEntities: ReadonlyArray<ValidatableEntity>): PersonalReadJudge {
    return personalReadOf(withPersonNames(entity), allEntities.map(withPersonNames));
}

function withPersonNames(entity: ValidatableEntity): ValidatableEntity {
    return {
        ...entity,
        fields: entity.fields.map((field) => ({
            ...field,
            ...(isPersonNameField(entity.name, field.name) ? { personal: true } : {}),
            ...(field.compute ? { compute: { ...field.compute, strategy: 'read' as const } } : {}),
        })),
    };
}

/**
 * Where a name is read, as the evaluator reads it (`createRecordContext`): inside an aggregation a
 * bare field name is the aggregated row's, while a path, `persisted.` and a nested aggregation are
 * still resolved against the record that owns the expression.
 */
interface ReadScope {
    readonly rows: ValidatableEntity;
    readonly owner: ValidatableEntity;
    /** Inside a lookup's filter: the entity of the WRITTEN record, whose fields `written.<field>` names. */
    readonly written?: ValidatableEntity;
}

/** What reading `field` of `entity` reads: the field itself when `personal`, and through a read-strategy computation. */
const unresolved = <Found>(walk: Walk<Found>, read: UnresolvedRead): UnresolvedRead | undefined => {
    walk.also?.unresolved?.(read);
    return walk.stopAtUnresolved ? read : undefined;
};

function readOfField<Found>(
    field: ValidatableField,
    entity: ValidatableEntity,
    walk: Walk<Found>,
): Found | UnresolvedRead | undefined {
    const hit = walk.found(field, entity);
    if (hit !== undefined) return hit;
    if (field.compute?.strategy !== 'read' || walk.also?.stopAtComputed === true) return undefined;
    const key = `${entity.name}.${field.name}`;
    if (walk.visited.has(key)) return undefined;
    walk.visited.add(key);
    let ast: ExpressionAST;
    try {
        ast = parseExpression(field.compute.expression);
    } catch {
        // A published computation parses; one that does not cannot be shown to read nothing.
        return unresolved(walk, { kind: 'unresolved', entity: entity.name, path: field.name });
    }
    // A computed field is computed over its own record, whatever reached it.
    return firstRead(ast, { rows: entity, owner: entity }, walk);
}

/**
 * What a path reads from `from`. A name `from` does not declare is unresolved: publish refuses one
 * at its own entity, so a name met here is a hop the catalog cannot place, never "reads nothing".
 */
function readOfPath<Found>(
    path: readonly string[],
    from: ValidatableEntity,
    walk: Walk<Found>,
): Found | UnresolvedRead | undefined {
    const root = rootOf({ entity: from, catalog: walk.allEntities, reachOf: recordReachOf }, path[0] as string);
    if (root.kind === 'as-of') return undefined;
    if (root.kind === 'actor') {
        if (path[1] !== ACTOR_NAME_MEMBER) return undefined;
        walk.also?.actorName?.();
        return walk.actorName;
    }
    // `persisted.<field>` is the owner's own field before the write: one hop, no reference. A single-record entity
    // read by its name (FR-010) is a hop onto its one record, whose fields are read as a reference's target's are.
    const start = root.kind === 'prior' ? { entity: from, steps: path.slice(1) }
        : root.kind === 'single' ? { entity: root.entity, steps: path.slice(1) }
            : root.kind === 'link' || root.kind === 'own' ? { entity: from, steps: path, first: root.field }
                : undefined;
    if (start === undefined) return unresolved(walk, { kind: 'unresolved', entity: from.name, path: path.join('.') });
    const { steps } = start;
    let entity = start.entity;
    for (let i = 0; i < steps.length; i++) {
        const field = i === 0 && start.first !== undefined ? start.first : entity.fields.find(f => f.name === steps[i]);
        if (!field) return unresolved(walk, { kind: 'unresolved', entity: from.name, path: path.join('.') });
        const read = readOfField(field, entity, walk);
        if (read) return read;
        if (i === steps.length - 1) return undefined;
        // A member of a value that is not a reference (an address's `city`) is part of that value.
        if (field.type !== 'reference' && field.type !== 'reference[]') return undefined;
        const target = walk.allEntities.find(e => e.name === field.references);
        if (!target) return unresolved(walk, { kind: 'unresolved', entity: from.name, path: path.join('.') });
        entity = target;
    }
    return undefined;
}

function firstRead<Found>(
    node: ExpressionAST,
    scope: ReadScope,
    walk: Walk<Found>,
): Found | UnresolvedRead | undefined {
    const within = (child: ExpressionAST): Found | UnresolvedRead | undefined => firstRead(child, scope, walk);
    switch (node.type) {
    case 'Identifier':
        return readOfPath([node.name], scope.rows, walk);
    case 'Member': {
        const path = flattenReference(node);
        if (path !== null) {
            const steps = path.split('.');
            if (scope.written !== undefined && steps[0] === WRITTEN_ROOT) return readOfPath(steps.slice(1), scope.written, walk);
            return readOfPath(steps, scope.owner, walk);
        }
        // A member of a computed value names a field of whatever record the computation answers.
        return within(node.object)
            ?? unresolved(walk, { kind: 'unresolved', entity: scope.owner.name, path: node.property });
    }
    case 'Binary':
    case 'CalendarOp':
        return within(node.left) ?? within(node.right);
    case 'Unary':
    case 'TemporalText':
        return within(node.operand);
    case 'Aggregation': {
        const readsNoRow = node.expression === undefined && node.filter === undefined;
        if (readsNoRow && (node.fn === 'count' || walk.also?.readsCollections !== true)) return undefined;
        const source = resolveAggregationSource(node, scope.owner, walk.allEntities);
        if (!source) return unresolved(walk, { kind: 'unresolved', entity: scope.owner.name, path: node.collection });
        const { target } = source;
        if (walk.also?.readsCollections === true) {
            // Every field the aggregation reads the rows by: a forward one's list, a reverse one's links.
            const through = source.kind === 'reverse'
                ? fieldsOfBackPath(source.target, source.backRef, walk.allEntities)
                : [{ field: source.field, entity: scope.owner }];
            for (const { field, entity } of through) walk.found(field, entity);
        }
        const rows: ReadScope = { rows: target, owner: scope.owner, ...(node.via !== undefined ? { written: scope.owner } : {}) };
        return (node.expression && firstRead(node.expression, rows, walk))
            ?? (node.filter && firstRead(node.filter, rows, walk))
            ?? undefined;
    }
    case 'Call':
        for (const arg of node.args) {
            const read = within(arg);
            if (read) return read;
        }
        return undefined;
    case 'Conditional':
        return within(node.test) ?? within(node.consequent) ?? within(node.alternate);
    case 'Literal':
    case 'DateLiteral':
    case 'DatetimeLiteral':
    case 'TimeLiteral':
    case 'PeriodLiteral':
        return undefined;
    default: {
        // A node kind added to the grammar is judged here before it is admitted: never as reading nothing.
        const unjudged: never = node;
        return unjudged;
    }
    }
}

/** The fields a reverse aggregation's `backRef` path reads, each with the entity it belongs to; it stops at the first it cannot follow. */
function fieldsOfBackPath(
    target: ValidatableEntity,
    backRef: string,
    allEntities: ReadonlyArray<ValidatableEntity>,
): Array<{ readonly field: ValidatableField; readonly entity: ValidatableEntity }> {
    const read: Array<{ field: ValidatableField; entity: ValidatableEntity }> = [];
    let at: ValidatableEntity | undefined = target;
    for (const name of backRefLinks(backRef)) {
        const field: ValidatableField | undefined = at?.fields.find((f) => f.name === name);
        if (at === undefined || field === undefined) break;
        read.push({ field, entity: at });
        at = allEntities.find((e) => e.name === field.references);
    }
    return read;
}
