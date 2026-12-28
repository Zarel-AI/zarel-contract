// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Whether an aggregation can be evaluated as ONE SQL aggregate — the single authority — and, when it
 * can, the plan SQL evaluates.
 *
 * Asked by the computed engine, which pushes what this admits down to SQL and evaluates the rest in
 * memory, and by the publish validator, which refuses a REVERSE aggregation this declines: a
 * reverse aggregation reads the rows of another entity, the in-memory evaluator has no such rows,
 * so a declined one has no evaluator at all. The decision lived in the runtime alone, and a
 * `transfers@payee.max(amount)` over a coded amount published clean and was reported `failed` on
 * every record. One function now answers both, so they cannot disagree.
 *
 * Admitting an aggregation means its SQL answers what the expression engine answers, not merely
 * that SQL can be written for it. A JSONB extraction is text, so an emitter choosing a cast by the
 * shape of an expression compared two numbers as strings (`'10' < '9'`) and a boolean with text.
 * So the decision LOWERS the aggregation to a {@link PushedAggregate}: every per-row value carries
 * its {@link SqlReading}, chosen from its expression type by the same type oracle that typed it at
 * publish, and every operation is one whose SQL form is exact — null semantics included. A shape
 * whose SQL answer would differ is refused, naming why ({@link SqlDivergence}).
 *
 * Emitting the SQL is not this package's — it needs a database client, which this package does not
 * depend on. The emitter compiles the plan and decides nothing; it is held by a test of its own to
 * answering what the engine answers for every shape this admits.
 */
import { isPersonNameField } from '@zarel-ai/core';
import { ACTOR_BASE, AS_OF_NAME, type AggregationFunction, type AggregationNode, type ExpressionAST } from '@zarel-ai/expression-core';
import { all, codedAggregateSqlOf } from '@zarel-ai/contract-model/field-types';
import type { ValidatableEntity } from './expression-validator.js';
import { resolveAggregationSource, resolveBackChain, type BackLinkRefusal } from './aggregation-target.js';
import { buildTypeScope } from './type-scope.js';
import { inferExpressionType, isCodedMagnitudeType, type ExpressionType, type TypeScope } from './type-inference.js';
import type { SuppliedValues } from './supplied-values.js';

/** Which rows the aggregate reads. */
export type AggregationRows =
    /** The owner's `reference[]` field holds the target ids. */
    | { readonly kind: 'forward'; readonly collectionField: string }
    /**
     * The target rows point back at the owner through `links`: a single stored `reference` of theirs, and
     * from the record it names one more each, until the last names the owner.
     */
    | { readonly kind: 'reverse'; readonly links: readonly [ReverseLink, ...ReverseLink[]] };

/**
 * One link of a reverse aggregation's path: `field` of the entity `source`, a stored `reference` to
 * `pointsAt`. The first link's `source` is the aggregated entity, each next one's the entity the link
 * before points at, and the last link's `pointsAt` is the owner — the entity its rows are indexed under
 * (`runtime."records/references"`).
 */
export interface ReverseLink {
    readonly source: string;
    readonly field: string;
    readonly pointsAt: string;
}

/** A shape SQL can compute, but only the expression engine computes correctly. */
export type EngineOnlyOperand =
    /** A zoned wall-clock — Postgres cannot apply the IANA rules the engine does. */
    | 'datetime'
    /** A time of day — its ms-of-day canonicalization is the engine's. */
    | 'time'
    /** A coded amount — stored as an object with its unit, which a numeric cast neither reads nor keeps apart. */
    | 'coded-magnitude'
    /** A calendar period — calendar and DST arithmetic is the engine's. */
    | 'period'
    /** `date ± duration` — `timestamptz ± numeric` is a Postgres type error (a duration is ms). */
    | 'date-shift'
    /** A date-valued `? :` — the aggregate cannot re-serialize a `CASE`-produced `timestamptz`. */
    | 'date-conditional';

/** Why an aggregation is not one SQL aggregate. */
export type AggregationPushRefusal =
    /** `sum()` / `avg()` / `min()` / `max()` with nothing to aggregate. */
    | { readonly kind: 'no-value'; readonly fn: Exclude<AggregationFunction, 'count'> }
    /** A node SQL does not evaluate per row: navigation, a call, a nested aggregation, a temporal literal. */
    | { readonly kind: 'not-per-row-sql'; readonly node: ExpressionAST }
    /** The collection resolves to no entity — the reference pass reports it at publish. */
    | { readonly kind: 'no-target' }
    | {
        readonly kind: 'engine-only';
        readonly node: ExpressionAST;
        readonly operand: EngineOnlyOperand;
        /** The operand's expression type, so a message names it in the author's words. */
        readonly type: ExpressionType;
    }
    /** The aggregated value's type has no SQL aggregate of that function (`min` of a string). */
    | { readonly kind: 'value-type'; readonly fn: Exclude<AggregationFunction, 'count'>; readonly valueType: ExpressionType }
    /**
     * A read-strategy computed field: it is computed when a record is read and never stored, so SQL
     * would read it as null on every row.
     */
    | { readonly kind: 'not-stored'; readonly node: ExpressionAST }
    /**
     * A `personal` field (ADR-0153 D1): its value is sealed outside `data`, under its subject's key, so
     * SQL would read it as null on every row. Only the application reads it, after decrypting it.
     */
    | { readonly kind: 'sealed'; readonly node: ExpressionAST }
    /**
     * Something a computed field's lowering reads beyond its row — a read field, a navigation, an
     * aggregation — that SQL cannot evaluate, with why. Only that lowering makes one.
     */
    | { readonly kind: 'beyond-the-row'; readonly node: ExpressionAST; readonly reason: string }
    /**
     * A reverse aggregation with a link of its `backRef` path that is no stored single `reference` of
     * the entity it is read from: SQL finds the rows that point back by the references records store, so
     * a field that is not one (`not-a-reference`), a reference that names no entity (`names-no-entity`)
     * or an entity the contract lacks (`unknown-entity`, only where another link follows), one computed
     * when a record is read and never stored (`not-stored`), or one sealed outside `data` (`sealed`,
     * ADR-0153 D1) would find none. `backRef` is that link and `entity` the entity it is read from.
     */
    | {
        readonly kind: 'no-back-reference';
        readonly backRef: string;
        readonly entity: string;
        readonly reason: BackLinkRefusal;
    }
    /** An operation whose SQL answer would differ from the engine's — see {@link SqlDivergence}. */
    | {
        readonly kind: 'not-sql-equivalent';
        readonly node: ExpressionAST;
        readonly cause: SqlDivergence;
        /** The operand types involved, so a message names them in the author's words. */
        readonly types: readonly ExpressionType[];
    };

/**
 * Why SQL would answer an operation differently from the expression engine. The engine evaluates
 * with JavaScript's operators, so each cause is a place where they and SQL's part ways.
 */
export type SqlDivergence =
    /** An operand of no known type (a reference, `null` outside `== null`): SQL must pick a reading. */
    | 'untyped'
    /** An operator over types it does not take as such (`memo + 1`, `memo == 9`, `settled * 2`): the engine coerces. */
    | 'operands'
    /** Ordering text: the engine compares UTF-16 code units, Postgres the database's collation. */
    | 'text-order'
    /** A non-boolean where a condition goes — a filter, a `? :` test, `and`/`or`/`not`: the engine reads truthiness. */
    | 'truthiness'
    /**
     * `%`: the engine's remainder is IEEE `fmod`, exact over binary floating point; Postgres has
     * none for `double precision`, and `numeric`'s is exact over a decimal that is not the
     * engine's value (`0.1` is not one tenth to the engine).
     */
    | 'remainder';

/**
 * How SQL reads a per-row value. Chosen from the value's expression TYPE, never from its syntax.
 * A number is `double` — SQL `double precision`, the engine's own binary floating point — never
 * `numeric`: an exact decimal answers `(1/3)*3 == 1` and `0.1 + 0.2 > 0.3` the other way.
 */
export type SqlReading = 'double' | 'instant' | 'text' | 'boolean';

/**
 * One per-row value of a pushed aggregation, its SQL reading decided. Each operation's SQL form is
 * exact against the engine's: `==` is `IS NOT DISTINCT FROM` (the engine's `===`, which holds for
 * two nulls), `/` by zero is null, `and`/`or` return the operand the engine returns, and
 * `not` of null is true.
 */
export type PushedValue =
    | { readonly op: 'field'; readonly name: string; readonly reading: SqlReading }
    /**
     * A stored `time` column read as its milliseconds of day — the number the engine compares a `time` by.
     * The column holds ONE canonical `HH:mm:ss[.fff]` text per clock time (`normalizeTimeForStorage`), so
     * the cast is exact. Only a lookup's rows make one.
     */
    | { readonly op: 'clock'; readonly name: string; readonly reading: 'double' }
    /**
     * A value of the WRITTEN record a lookup's filter names, which the engine evaluates (it alone holds the
     * zone rules) and binds at read time: `index` is its place in the lookup's parameters.
     */
    | { readonly op: 'parameter'; readonly index: number; readonly reading: 'double' | 'instant' | 'text' | 'boolean' }
    | { readonly op: 'constant'; readonly value: number | string | boolean; readonly reading: SqlReading }
    /** A promoted date literal, as its UTC-ms epoch. */
    | { readonly op: 'instant'; readonly epoch: number; readonly reading: 'instant' }
    | {
        readonly op: 'arithmetic'; readonly operator: '+' | '-' | '*' | '/';
        readonly left: PushedValue; readonly right: PushedValue; readonly reading: 'double';
    }
    /** `instant − instant`, in milliseconds — a duration, as the engine computes it. */
    | { readonly op: 'span'; readonly left: PushedValue; readonly right: PushedValue; readonly reading: 'double' }
    | { readonly op: 'negate'; readonly operand: PushedValue; readonly reading: 'double' }
    | {
        readonly op: 'order'; readonly operator: '<' | '<=' | '>' | '>=';
        readonly left: PushedValue; readonly right: PushedValue; readonly reading: 'boolean';
    }
    | {
        readonly op: 'same'; readonly negated: boolean;
        readonly left: PushedOperand; readonly right: PushedOperand; readonly reading: 'boolean';
    }
    | { readonly op: 'and' | 'or'; readonly left: PushedValue; readonly right: PushedValue; readonly reading: 'boolean' }
    | { readonly op: 'not'; readonly operand: PushedValue; readonly reading: 'boolean' }
    | {
        readonly op: 'choose'; readonly test: PushedValue;
        readonly consequent: PushedValue; readonly alternate: PushedValue; readonly reading: SqlReading;
    }
    /**
     * The value of one field read through a single `reference` of the row: `value` is read on the
     * record `via` names, of entity `target`. Only a computed field's lowering makes one
     * (`computed-value-lowering.ts`); an aggregation's per-row value never navigates.
     */
    | { readonly op: 'navigate'; readonly via: string; readonly target: string; readonly value: PushedValue; readonly reading: SqlReading }
    /**
     * An aggregation over the rows `rows` names, read for this row: a correlated SQL aggregate. Only a
     * computed field's lowering makes one; an aggregation's own value never nests another.
     */
    | {
        readonly op: 'aggregate'; readonly target: string; readonly rows: AggregationRows;
        readonly aggregate: ScalarAggregate; readonly reading: 'double';
    };

/** An operand of `==`/`!=`: a value, or the literal `null` — the one place `null` is admitted. */
export type PushedOperand = PushedValue | { readonly op: 'null' };

/**
 * What SQL aggregates. A `count` counts the rows its filter keeps and reads no value — the engine
 * never evaluates one — so only the other functions carry the value they aggregate.
 */
export type PushedAggregate =
    | { readonly fn: 'count'; readonly filter?: PushedValue; readonly resultType: 'number' }
    | {
        readonly fn: Exclude<AggregationFunction, 'count'>;
        readonly value: PushedValue;
        /** A `boolean` reading; a row is kept when it is true. */
        readonly filter?: PushedValue;
        /** `date` for a `min`/`max` over a date — emitted as epoch-ms and re-serialized. */
        readonly resultType: 'date' | 'number';
    }
    | {
        /**
         * A stored coded field (`currency`) summed, or its extreme taken, by the SQL its own type supplies
         * (`CodedMagnitude.sql`): the plan names the field and the type, and the emitter asks that type.
         */
        readonly fn: 'sum' | 'min' | 'max';
        readonly coded: { readonly field: string; readonly type: string };
        readonly filter?: PushedValue;
        readonly resultType: 'coded';
    };

/** An aggregate whose SQL answer is one number or date, which a value of another query can read. */
export type ScalarAggregate = Exclude<PushedAggregate, { readonly resultType: 'coded' }>;

export type AggregationPushDecision =
    | {
        readonly kind: 'push';
        readonly target: ValidatableEntity;
        readonly rows: AggregationRows;
        readonly aggregate: PushedAggregate;
    }
    | { readonly kind: 'refused'; readonly refusal: AggregationPushRefusal };

/**
 * Decide whether `agg`, owned by `owner`, is one SQL aggregate — and if so, over which rows and
 * as which {@link PushedAggregate}. `agg` is the type pass's REWRITTEN node (literals promoted),
 * exactly what the runtime stores and evaluates.
 */
export function decideAggregationPush(
    agg: AggregationNode,
    owner: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
    lookup?: LookupSide,
): AggregationPushDecision {
    const refused = (refusal: AggregationPushRefusal): AggregationPushDecision => ({ kind: 'refused', refusal });

    // `count` counts the rows its filter keeps; the engine never evaluates a value given to it, so
    // nothing here reads one either.
    const value = agg.fn === 'count' ? undefined : agg.expression;
    const parameters = lookup?.parameters;
    const notSQL = firstNodeSQLCannotEvaluate(value, parameters) ?? firstNodeSQLCannotEvaluate(agg.filter, parameters);
    if (notSQL) return refused({ kind: 'not-per-row-sql', node: notSQL });

    const source = resolveAggregationSource(agg, owner, allEntities);
    if (!source) return refused({ kind: 'no-target' });
    const { target } = source;
    let rows: AggregationRows;
    if (source.kind === 'reverse') {
        const chain = resolveBackChain(target, source.backRef, allEntities);
        if (chain.kind === 'refused') return refused({ kind: 'no-back-reference', backRef: chain.field, entity: chain.source.name, reason: chain.reason });
        rows = { kind: 'reverse', links: chain.links.map((l) => ({ source: l.source.name, field: l.field.name, pointsAt: l.pointsAt })) as [ReverseLink, ...ReverseLink[]] };
    } else {
        rows = { kind: 'forward', collectionField: source.field.name };
    }

    // Typed in the COLLECTION scope by the one type oracle — how SQL reads a value is a matter of
    // its type, never of a re-derived field set.
    const reader = rowReaderOf(target, allEntities, lookup);
    const admitted = lookup === undefined ? undefined : (n: ExpressionAST): boolean => reader.admitsInSql(n);
    // A stored coded field under `sum`, `min` or `max` is the one coded operand SQL aggregates: its type
    // supplies the SQL. Anything else coded — `avg`, arithmetic, a comparison — is the engine's.
    const codedField = value !== undefined && (agg.fn === 'sum' || agg.fn === 'min' || agg.fn === 'max') ? codedFieldOf(value, reader) : null;
    if (codedField && 'refusal' in codedField) return refused(codedField.refusal);
    const engineOnly = (codedField ? null : firstEngineOnlyOperand(value, reader.typeAt, admitted))
        ?? firstEngineOnlyOperand(agg.filter, reader.typeAt, admitted);
    if (engineOnly) return refused({ kind: 'engine-only', ...engineOnly });

    const filter = agg.filter ? lowerCondition(agg.filter, reader) : undefined;
    let aggregate: PushedAggregate;
    if (agg.fn === 'count') {
        if (filter?.kind === 'refused') return refused(filter.refusal);
        aggregate = { fn: 'count', ...(filter ? { filter: filter.value } : {}), resultType: 'number' };
    } else if (!value) {
        return refused({ kind: 'no-value', fn: agg.fn });
    } else if (codedField) {
        if (filter?.kind === 'refused') return refused(filter.refusal);
        aggregate = { fn: agg.fn as 'sum' | 'min' | 'max', coded: codedField, ...(filter ? { filter: filter.value } : {}), resultType: 'coded' };
    } else {
        const lowered = lower(value, reader);
        if (lowered.kind === 'refused') return refused(lowered.refusal);
        if (filter?.kind === 'refused') return refused(filter.refusal);
        const resultType = sqlAggregateResult(agg.fn, lowered.value.reading);
        if (!resultType) return refused({ kind: 'value-type', fn: agg.fn, valueType: reader.typeAt(value) });
        aggregate = { fn: agg.fn, value: lowered.value, ...(filter ? { filter: filter.value } : {}), resultType };
    }

    return {
        kind: 'push',
        target,
        rows,
        aggregate,
    };
}

/**
 * The stored coded field `node` names, or why SQL cannot read it, or `null` when `node` is no coded
 * field at all. The same stored/sealed screens as a number field (`lower`'s `Identifier`).
 */
function codedFieldOf(
    node: ExpressionAST,
    reader: RowReader,
): { readonly field: string; readonly type: string } | { readonly refusal: AggregationPushRefusal } | null {
    const type = reader.typeAt(node);
    if (node.type !== 'Identifier' || !isCodedMagnitudeType(type) || codedAggregateSqlOf(type) === null) return null;
    if (reader.sealed(node.name)) return { refusal: { kind: 'sealed', node } };
    if (!reader.stored(node.name)) return { refusal: { kind: 'not-stored', node } };
    return { field: node.name, type };
}

/** A row predicate lowered to SQL, or the first reason its SQL would not answer what the engine answers. */
export type RowPredicateLowering =
    | { readonly kind: 'lowered'; readonly value: PushedValue }
    | { readonly kind: 'refused'; readonly refusal: AggregationPushRefusal };

/**
 * Lower a boolean condition over ONE row of `entity` — a check's predicate, read over a stored
 * record — to the {@link PushedValue} SQL evaluates per row, or refuse it, naming why. The same
 * authority, walk and readings as an aggregation's filter: a node SQL does not evaluate per row
 * (navigation, a call, an aggregation), an operand only the engine evaluates, a field that is not
 * stored, or an operation SQL answers differently, refuses. Its value has a `boolean` reading, and a
 * row it holds for is one where the engine's answer is truthy: SQL's null is the engine's null,
 * which is falsy, so a `WHERE` over it keeps exactly the rows the engine would fire on.
 *
 * `node` is the REWRITTEN predicate (`analyzeTemporalExpression`, literals promoted), as the write
 * path evaluates it.
 */
export function lowerRowPredicate(
    node: ExpressionAST,
    entity: ValidatableEntity,
    allEntities: ReadonlyArray<ValidatableEntity>,
): RowPredicateLowering {
    const notSQL = firstNodeSQLCannotEvaluate(node);
    if (notSQL) return { kind: 'refused', refusal: { kind: 'not-per-row-sql', node: notSQL } };
    const reader = rowReaderOf(entity, allEntities);
    const engineOnly = firstEngineOnlyOperand(node, reader.typeAt);
    if (engineOnly) return { kind: 'refused', refusal: { kind: 'engine-only', ...engineOnly } };
    return lowerCondition(node, reader);
}

/**
 * How SQL reads a row of `entity`: each node's type, by the one type oracle that typed it at
 * publish, and whether a field is stored on the row at all.
 */
export interface RowReader {
    readonly typeAt: (n: ExpressionAST) => ExpressionType;
    readonly stored: (field: string) => boolean;
    readonly sealed: (field: string) => boolean;
    /** A stored `reference` to `users`: it holds the person's `users` record id, which SQL reads as text beside `actor`, the acting person's record id as text. */
    readonly personReference: (field: string) => boolean;
    /** A node a lookup reads in SQL although its type is engine-only: a written-side parameter, a stored `time` column. */
    readonly admitsInSql: (n: ExpressionAST) => boolean;
    /** The lookup's written-side parameters, by node identity — absent outside a lookup. */
    readonly parameters?: ParameterTable;
    /**
     * What `actor` and `as_of` read as, each a bound constant. One absent reads as a field the row does not store, which
     * refuses: nothing but a lowering made for one person, or one day, may read it.
     */
    readonly supplied?: SuppliedValues;
    /**
     * What a computed field's lowering reads beyond the row's stored fields: a read-strategy field
     * of the row, a navigation through one reference and an aggregation. Absent, as for an
     * aggregation's value and a check's predicate, each of those refuses.
     */
    readonly beyondTheRow?: {
        readonly readField: (node: Extract<ExpressionAST, { type: 'Identifier' }>) => Lowered;
        readonly member: (node: Extract<ExpressionAST, { type: 'Member' }>) => Lowered;
        readonly aggregation: (node: AggregationNode) => Lowered;
    };
}

/**
 * What a lookup adds to an aggregation: the written record's own type scope, so `written.<field>` types
 * in the filter, and the filter's written-only sub-expressions, each a bound parameter.
 */
export interface LookupSide {
    readonly written: TypeScope;
    readonly parameters: ParameterTable;
}

/** The written-only sub-expressions of a lookup's filter: each node (by identity) and the place it is bound at. */
export type ParameterTable = ReadonlyMap<ExpressionAST, { readonly index: number; readonly reading: 'double' | 'instant' | 'text' | 'boolean' }>;

export function rowReaderOf(entity: ValidatableEntity, allEntities: ReadonlyArray<ValidatableEntity>, lookup?: LookupSide): RowReader {
    const scope = buildTypeScope(entity, allEntities, lookup?.written);
    const computedAtRead = new Set(entity.fields.filter(f => f.compute?.strategy === 'read').map(f => f.name));
    // A person's name is sealed outside `data` too, and the row's CHECK holds no copy of it there (ADR-0153 Amendment 15).
    const personal = new Set(entity.fields.filter(f => f.personal === true || isPersonNameField(entity.name, f.name)).map(f => f.name));
    const userReferences = new Set(entity.fields.filter(f => f.type === 'reference' && f.references === 'users' && f.compute === undefined && f.personal !== true).map(f => f.name));
    return {
        typeAt: (n: ExpressionAST): ExpressionType => inferExpressionType(n, scope),
        stored: (field: string): boolean => !computedAtRead.has(field),
        sealed: (field: string): boolean => personal.has(field),
        personReference: (field: string): boolean => userReferences.has(field),
        admitsInSql: (n: ExpressionAST): boolean => lookup !== undefined && (lookup.parameters.has(n)
            || (n.type === 'Identifier' && !computedAtRead.has(n.name) && !personal.has(n.name) && inferExpressionType(n, scope) === 'time')),
        ...(lookup === undefined ? {} : { parameters: lookup.parameters }),
    };
}

/**
 * The first node SQL does not evaluate per row, or `null`. Admits the node kinds the emitter
 * compiles — literals, a promoted date literal, a field of the aggregated row, and arithmetic,
 * comparison, logic and `? :` over them — and nothing else.
 */
function firstNodeSQLCannotEvaluate(node: ExpressionAST | undefined, parameters?: ParameterTable): ExpressionAST | null {
    if (!node) return null;
    if (parameters?.has(node)) return null;
    const next = (n: ExpressionAST | undefined): ExpressionAST | null => firstNodeSQLCannotEvaluate(n, parameters);
    switch (node.type) {
    case 'Literal':
    case 'DateLiteral':
    case 'Identifier':
        return null;
    case 'Binary':
        return next(node.left) ?? next(node.right);
    case 'Unary':
        return next(node.operand);
    case 'Conditional':
        return next(node.test)
            ?? next(node.consequent)
            ?? next(node.alternate);
    default:
        return node;
    }
}

/**
 * The first operand whose evaluation belongs to the engine, or `null` — over a node already known
 * to be per-row SQL, so the walk follows exactly the kinds {@link firstNodeSQLCannotEvaluate} admits.
 */
export function firstEngineOnlyOperand(
    node: ExpressionAST | undefined,
    typeAt: (n: ExpressionAST) => ExpressionType,
    admitted?: (n: ExpressionAST) => boolean,
): { node: ExpressionAST; operand: EngineOnlyOperand; type: ExpressionType } | null {
    if (!node) return null;
    if (admitted?.(node)) return null;
    const type = typeAt(node);
    if (type === 'datetime') return { node, operand: 'datetime', type };
    if (type === 'time') return { node, operand: 'time', type };
    // Asked as a CLASSIFICATION, not as a type name, so a second coded type is never judged emittable.
    if (isCodedMagnitudeType(type)) return { node, operand: 'coded-magnitude', type };
    if (type === 'period') return { node, operand: 'period', type };
    switch (node.type) {
    case 'Binary':
        if ((node.operator === '+' || node.operator === '-') && type === 'date') return { node, operand: 'date-shift', type };
        return firstEngineOnlyOperand(node.left, typeAt, admitted) ?? firstEngineOnlyOperand(node.right, typeAt, admitted);
    case 'Conditional':
        if (type === 'date') return { node, operand: 'date-conditional', type };
        return firstEngineOnlyOperand(node.test, typeAt, admitted)
            ?? firstEngineOnlyOperand(node.consequent, typeAt, admitted)
            ?? firstEngineOnlyOperand(node.alternate, typeAt, admitted);
    case 'Unary':
        return firstEngineOnlyOperand(node.operand, typeAt, admitted);
    default:
        return null;
    }
}

/**
 * How SQL reads a value of each field-type-backed expression type, from the registry's own
 * comparison descriptor: a JSON number is `double`, a plain offset-explicit instant is `instant`.
 * A zoned or wall-clock text form has no reading here — those are the engine's (`EngineOnlyOperand`).
 */
const READING_BY_TYPE: ReadonlyMap<string, SqlReading> = new Map(all().flatMap((m) => {
    const form = m.SqlComparable?.storedForm;
    const reading: SqlReading | null = form === 'numeric' ? 'double' : form === 'plain' ? 'instant' : null;
    return reading ? [[m.meta.name, reading] as const] : [];
}));

/** The SQL reading of an expression type, or `null` when SQL has none that is the engine's. */
export function readingOf(type: ExpressionType): SqlReading | null {
    if (type === 'string') return 'text';
    if (type === 'boolean') return 'boolean';
    if (type === 'number') return 'double';
    return READING_BY_TYPE.get(type) ?? null;
}

export type Lowered = { readonly kind: 'lowered'; readonly value: PushedValue } | { readonly kind: 'refused'; readonly refusal: AggregationPushRefusal };

const diverges = (node: ExpressionAST, cause: SqlDivergence, types: readonly ExpressionType[]): Lowered =>
    ({ kind: 'refused', refusal: { kind: 'not-sql-equivalent', node, cause, types } });

/** Lower `node` and hold it to a `boolean` reading — a filter, a `? :` test, an `and`/`or`/`not` operand. */
function lowerCondition(node: ExpressionAST, reader: RowReader): Lowered {
    const lowered = lower(node, reader);
    if (lowered.kind === 'refused' || lowered.value.reading === 'boolean') return lowered;
    return diverges(node, 'truthiness', [reader.typeAt(node)]);
}

/**
 * Lower a per-row node to its {@link PushedValue}, or the first operation whose SQL would answer
 * differently from the engine. Over a node already known to be per-row SQL with no engine-only
 * operand, so the walk follows exactly the kinds {@link firstNodeSQLCannotEvaluate} admits.
 */
export function lower(node: ExpressionAST, reader: RowReader): Lowered {
    const { typeAt } = reader;
    const ok = (value: PushedValue): Lowered => ({ kind: 'lowered', value });
    const parameter = reader.parameters?.get(node);
    if (parameter !== undefined) return ok({ op: 'parameter', index: parameter.index, reading: parameter.reading });
    switch (node.type) {
    case 'Literal': {
        if (node.value === null) return diverges(node, 'untyped', ['unknown']);
        const reading = readingOf(typeAt(node));
        return reading ? ok({ op: 'constant', value: node.value, reading }) : diverges(node, 'untyped', [typeAt(node)]);
    }
    case 'DateLiteral':
        return ok({ op: 'instant', epoch: node.epoch, reading: 'instant' });
    case 'Identifier': {
        if (node.name === ACTOR_BASE) {
            return reader.supplied?.actor === undefined ? { kind: 'refused', refusal: { kind: 'not-stored', node } } : ok({ op: 'constant', value: reader.supplied.actor, reading: 'text' });
        }
        if (node.name === AS_OF_NAME) {
            return reader.supplied?.asOf === undefined ? { kind: 'refused', refusal: { kind: 'not-stored', node } } : ok({ op: 'instant', epoch: reader.supplied.asOf, reading: 'instant' });
        }
        if (reader.sealed(node.name)) return { kind: 'refused', refusal: { kind: 'sealed', node } };
        if (!reader.stored(node.name)) {
            return reader.beyondTheRow ? reader.beyondTheRow.readField(node) : { kind: 'refused', refusal: { kind: 'not-stored', node } };
        }
        if (reader.admitsInSql(node)) return ok({ op: 'clock', name: node.name, reading: 'double' });
        if (reader.personReference(node.name)) return ok({ op: 'field', name: node.name, reading: 'text' });
        const reading = readingOf(typeAt(node));
        return reading ? ok({ op: 'field', name: node.name, reading }) : diverges(node, 'untyped', [typeAt(node)]);
    }
    case 'Unary': {
        if (node.operator === 'not') {
            const operand = lowerCondition(node.operand, reader);
            return operand.kind === 'refused' ? operand : ok({ op: 'not', operand: operand.value, reading: 'boolean' });
        }
        const operand = lower(node.operand, reader);
        if (operand.kind === 'refused') return operand;
        return operand.value.reading === 'double'
            ? ok({ op: 'negate', operand: operand.value, reading: 'double' })
            : diverges(node, 'operands', [typeAt(node.operand)]);
    }
    case 'Conditional': {
        const test = lowerCondition(node.test, reader);
        if (test.kind === 'refused') return test;
        const consequent = lower(node.consequent, reader);
        if (consequent.kind === 'refused') return consequent;
        const alternate = lower(node.alternate, reader);
        if (alternate.kind === 'refused') return alternate;
        if (consequent.value.reading !== alternate.value.reading) {
            return diverges(node, 'operands', [typeAt(node.consequent), typeAt(node.alternate)]);
        }
        return ok({
            op: 'choose', test: test.value, consequent: consequent.value, alternate: alternate.value,
            reading: consequent.value.reading,
        });
    }
    case 'Binary':
        return lowerBinary(node, reader);
    case 'Member':
        return reader.beyondTheRow ? reader.beyondTheRow.member(node) : { kind: 'refused', refusal: { kind: 'not-per-row-sql', node } };
    case 'Aggregation':
        return reader.beyondTheRow ? reader.beyondTheRow.aggregation(node) : { kind: 'refused', refusal: { kind: 'not-per-row-sql', node } };
    default:
        return { kind: 'refused', refusal: { kind: 'not-per-row-sql', node } };
    }
}

function lowerBinary(node: Extract<ExpressionAST, { type: 'Binary' }>, reader: RowReader): Lowered {
    const { typeAt } = reader;
    const ok = (value: PushedValue): Lowered => ({ kind: 'lowered', value });
    const types = (): ExpressionType[] => [typeAt(node.left), typeAt(node.right)];
    const { operator } = node;

    if (operator === 'and' || operator === 'or') {
        const left = lowerCondition(node.left, reader);
        if (left.kind === 'refused') return left;
        const right = lowerCondition(node.right, reader);
        if (right.kind === 'refused') return right;
        return ok({ op: operator, left: left.value, right: right.value, reading: 'boolean' });
    }

    if (operator === '==' || operator === '!=') {
        // `x == null` is the engine's presence test, and the one operation `null` takes part in.
        const isNull = (n: ExpressionAST): boolean => n.type === 'Literal' && n.value === null;
        const operand = (n: ExpressionAST): Lowered | { kind: 'null' } => (isNull(n) ? { kind: 'null' } : lower(n, reader));
        const left = operand(node.left);
        if (left.kind === 'refused') return left;
        const right = operand(node.right);
        if (right.kind === 'refused') return right;
        const asOperand = (o: Lowered | { kind: 'null' }): PushedOperand => (o.kind === 'lowered' ? o.value : { op: 'null' });
        if (left.kind === 'lowered' && right.kind === 'lowered' && left.value.reading !== right.value.reading) {
            return diverges(node, 'operands', types());
        }
        return ok({ op: 'same', negated: operator === '!=', left: asOperand(left), right: asOperand(right), reading: 'boolean' });
    }

    const left = lower(node.left, reader);
    if (left.kind === 'refused') return left;
    const right = lower(node.right, reader);
    if (right.kind === 'refused') return right;
    const l = left.value.reading;
    const r = right.value.reading;

    if (operator === '<' || operator === '<=' || operator === '>' || operator === '>=') {
        if (l !== r) return diverges(node, 'operands', types());
        if (l === 'text') return diverges(node, 'text-order', types());
        return ok({ op: 'order', operator, left: left.value, right: right.value, reading: 'boolean' });
    }
    // Arithmetic. An instant minus an instant is the one temporal form here: `date ± duration` was
    // refused as engine-only above, and the algebra refuses the rest at publish.
    if (operator === '-' && l === 'instant' && r === 'instant') {
        return ok({ op: 'span', left: left.value, right: right.value, reading: 'double' });
    }
    if (l !== 'double' || r !== 'double') return diverges(node, 'operands', types());
    if (operator === '%') return diverges(node, 'remainder', types());
    return ok({ op: 'arithmetic', operator, left: left.value, right: right.value, reading: 'double' });
}

/**
 * The SQL result type of `fn` over a value read as `reading`, or `null` when there is none. A sum
 * or an average takes a number (a duration is one, in milliseconds); a minimum or a maximum takes
 * one of those or an instant. Text and booleans have no aggregate the engine computes.
 */
function sqlAggregateResult(fn: Exclude<AggregationFunction, 'count'>, reading: SqlReading): 'date' | 'number' | null {
    if ((fn === 'min' || fn === 'max') && reading === 'instant') return 'date';
    return reading === 'double' ? 'number' : null;
}

/**
 * Why a refused aggregation cannot be one SQL aggregate, and what to aggregate instead — the
 * author-facing clause for a publish error. `collection` is the aggregated entity's name.
 */
export function explainAggregationPushRefusal(refusal: AggregationPushRefusal, collection: string): string {
    const instead = `aggregate a number, a duration, a date or a currency field of '${collection}' instead`;
    switch (refusal.kind) {
    case 'no-value':
        return `${refusal.fn}() names no value to aggregate: name a field of '${collection}'`;
    case 'not-per-row-sql':
        return `its ${describeNode(refusal.node)} is not evaluated per row in SQL, which reads only the `
            + `'${collection}' row's own fields, literals, arithmetic, comparisons, 'and'/'or'/'not' and '? :'. `
            + `Store the value as a field of '${collection}' and aggregate that`;
    case 'no-target':
        return `'${collection}' is not an entity it can aggregate`;
    case 'engine-only':
        return `${describeEngineOnly(refusal)}; ${instead}`;
    case 'value-type':
        return `${refusal.fn} of ${refusal.valueType} has no SQL aggregate — `
            + (refusal.fn === 'sum' || refusal.fn === 'avg'
                ? 'sum and avg take a number or a duration'
                : 'min and max take a number, a duration or a date')
            + `; ${instead}`;
    case 'not-stored':
        return `'${operandText(refusal.node)}' is a read-strategy computed field of '${collection}': it is computed when a `
            + 'record is read and never stored, so SQL would read it as null. Declare it `strategy: write` to store it, or '
            + 'aggregate the stored fields it is computed from';
    case 'sealed':
        return `'${operandText(refusal.node)}' is a personal field of '${collection}': its value is sealed outside \`data\` `
            + 'under its data subject\'s key, so SQL would read it as null. Only the application reads a personal value';
    case 'not-sql-equivalent':
        return describeDivergence(refusal);
    case 'beyond-the-row':
        return `its '${operandText(refusal.node)}' cannot be read by SQL: ${refusal.reason}`;
    case 'no-back-reference':
        return explainNoBackReference(refusal);
    }
}

/** Why the rows pointing back through a link of `backRef` cannot be found: none of them stores a reference through it. */
function explainNoBackReference(refusal: Extract<AggregationPushRefusal, { kind: 'no-back-reference' }>): string {
    const back = `'${refusal.backRef}'`;
    const entity = `'${refusal.entity}'`;
    switch (refusal.reason) {
    case 'not-a-reference':
        return `${back} is not a single reference field of ${entity}: the rows that point back are found by the `
            + `reference they store. Name a \`reference\` field of ${entity} (a path follows only stored scalar references)`;
    case 'names-no-entity':
        return `${back} is a reference field of ${entity} that names no entity: declare the entity it references`;
    case 'unknown-entity':
        return `${back} is a reference field of ${entity} that names an entity the contract does not declare, so the path cannot go on from it`;
    case 'not-stored':
        return `${back} is a read-strategy computed field of ${entity}: it is computed when a record is read and never `
            + 'stored, so no stored reference points back through it. Declare it `strategy: write`, or point back through a stored reference';
    case 'sealed':
        return `${back} is a personal field of ${entity}: its value is sealed outside \`data\`, so no stored `
            + 'reference points back through it. Point back through a reference that is not personal';
    }
}

function describeDivergence(refusal: Extract<AggregationPushRefusal, { kind: 'not-sql-equivalent' }>): string {
    const text = `'${operandText(refusal.node)}'`;
    const types = refusal.types.join(' and ');
    switch (refusal.cause) {
    case 'untyped':
        return `${text} has no type SQL can read it by — a reference, or null anywhere but '== null'. `
            + 'Compare a number, a duration, a date, a string or a boolean field instead';
    case 'operands':
        return `${text} applies '${operatorOf(refusal.node)}' to ${types}, which the expression engine evaluates with `
            + 'JavaScript\'s conversions and SQL does not; use operands of one type';
    case 'text-order':
        return `${text} orders text, which the expression engine does by character code and the database by its `
            + 'collation; compare text with == or != only';
    case 'truthiness':
        return `${text} is a ${types} where a condition is expected; the expression engine reads its truthiness, `
            + 'which SQL does not — write the comparison (for example \'!= 0\')';
    case 'remainder':
        return `${text} takes a remainder, which the expression engine computes exactly over binary floating point `
            + 'and SQL has no form of; store it in a write-strategy computed field of the entity aggregated and aggregate that '
            + '(a read-strategy field is not stored, so SQL cannot read it)';
    }
}

function operatorOf(node: ExpressionAST): string {
    switch (node.type) {
    case 'Binary': return node.operator;
    case 'Unary': return node.operator;
    case 'Conditional': return '? :';
    default: return node.type;
    }
}

function describeEngineOnly(refusal: Extract<AggregationPushRefusal, { kind: 'engine-only' }>): string {
    const text = `'${operandText(refusal.node)}'`;
    switch (refusal.operand) {
    case 'datetime':
        return `${text} is a datetime, whose zone rules only the expression engine applies`;
    case 'time':
        return `${text} is a time of day, whose canonical form only the expression engine computes`;
    case 'coded-magnitude':
        return `${text} is a ${refusal.type} — an amount stored with its unit: SQL aggregates only a stored `
            + `${refusal.type} field, by sum, min or max; an average, arithmetic or a comparison of it is the expression engine's`;
    case 'period':
        return `${text} is a calendar period, whose calendar arithmetic only the expression engine resolves`;
    case 'date-shift':
        return `${text} shifts a date by a duration, which SQL cannot compute (a duration is milliseconds, not an interval)`;
    case 'date-conditional':
        return `${text} chooses between dates, which the SQL aggregate cannot re-serialize`;
    }
}

export function describeNode(node: ExpressionAST): string {
    switch (node.type) {
    case 'Member': return `navigation '${operandText(node)}'`;
    case 'Call': return `function call '${node.callee}(...)'`;
    case 'Aggregation': return `nested aggregation '${node.collection}.${node.fn}(...)'`;
    case 'DatetimeLiteral': return 'datetime literal';
    case 'TimeLiteral': return 'time literal';
    case 'PeriodLiteral': return 'period literal';
    case 'CalendarOp': return 'calendar arithmetic';
    case 'TemporalText': return 'a date or time joined to a text';
    default: return `'${node.type}' node`;
    }
}

/** A short rendering of an operand for a message: a field, a navigation path or one operator over two. */
export function operandText(node: ExpressionAST): string {
    switch (node.type) {
    case 'Identifier': return node.name;
    case 'Member': return `${operandText(node.object)}.${node.property}`;
    case 'Literal': return JSON.stringify(node.value);
    case 'Binary': return `${operandText(node.left)} ${node.operator} ${operandText(node.right)}`;
    case 'Unary': return `${node.operator === 'not' ? 'not ' : '-'}${operandText(node.operand)}`;
    case 'Conditional': return `${operandText(node.test)} ? ${operandText(node.consequent)} : ${operandText(node.alternate)}`;
    default: return '...';
    }
}
