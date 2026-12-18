// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
export type ExpressionAST =
    | LiteralNode
    | DateLiteralNode
    | DatetimeLiteralNode
    | TimeLiteralNode
    | PeriodLiteralNode
    | CalendarOpNode
    | IdentifierNode
    | MemberNode
    | BinaryNode
    | UnaryNode
    | AggregationNode
    | CallNode
    | ConditionalNode;

export interface LiteralNode {
    readonly type: 'Literal';
    readonly value: number | string | boolean | null;
}

/**
 * A promoted temporal literal. Produced ONLY by the
 * type-directed rewrite in `analyzeTemporalExpression` — never by the parser —
 * when a strict-ISO string literal sits opposite a `date` operand. Carries the
 * canonical UTC-millisecond epoch (always finite; an unparseable literal is
 * never promoted), so the compiler emits it as a numeric constant that compares
 * against an already-canonicalized `date` field as number-vs-number.
 */
export interface DateLiteralNode {
    readonly type: 'DateLiteral';
    readonly epoch: number;
}

/**
 * A promoted zoned-datetime literal. Produced ONLY by the
 * type-directed rewrite in `analyzeTemporalExpression` when a strict RFC-9557 datetime
 * literal sits opposite a `datetime` (or `duration`) operand. Unlike {@link DateLiteralNode}
 * it does NOT carry a resolved epoch — resolving a named-zone wall-clock to an instant
 * needs the `ZoneResolver`, which the L1-pure type-inference pass never holds. It carries
 * the literal's parts — wall-clock, stated offset, named zone — and the runtime
 * (`compileExpression`, resolver-injected) resolves the instant from their RFC 9557 text
 * through the SAME parse a stored value goes through: a stated offset decides the
 * instant only if the zone has it there, and `Z` names the instant outright. It used to carry
 * ONE of the two, the zone when both were written, so a literal on a DST fold named the other
 * instant than the field it was compared with. A literal with neither is refused at publish.
 */
export interface DatetimeLiteralNode {
    readonly type: 'DatetimeLiteral';
    readonly wallClock: string;   // 'YYYY-MM-DDTHH:MM:SS[.frac]', as written
    readonly offset?: string;     // 'Z' / '-04:00', as written
    readonly zone?: string;       // IANA zone, as written inside `[...]`
}

/** The RFC 9557 text of a datetime literal — what the runtime parses, the way it parses a stored value. */
export function datetimeLiteralText(node: DatetimeLiteralNode): string {
    return `${node.wallClock}${node.offset ?? ''}${node.zone !== undefined ? `[${node.zone}]` : ''}`;
}

/**
 * A promoted time-of-day literal. Produced ONLY by the type-directed
 * rewrite in `analyzeTemporalExpression` when a strict-time string literal sits opposite a
 * `time` operand. A `time` is zoneless/dateless, so — unlike {@link DatetimeLiteralNode} —
 * the pure L1 pass resolves it fully: it carries the milliseconds-of-day (always finite; an
 * ill-formed literal is never promoted), and the compiler emits it as a numeric constant that
 * compares against an already-canonicalized `time` field as number-vs-number.
 */
export interface TimeLiteralNode {
    readonly type: 'TimeLiteral';
    readonly msOfDay: number;
}

/**
 * A promoted calendar-period literal. Produced by the type-directed rewrite when
 * a strict-period string (`P1M`) sits opposite a `period`/`date`/`datetime` operand. Carries the
 * VALIDATED RAW literal — canonicalization is deferred to runtime (`ctx.resolvePeriod` for a value
 * position, or the calendar resolver inside a `CalendarOpNode`), because it needs `Temporal.Duration`
 * (polyfill), which the pure L1 pass must not import — mirroring how {@link DatetimeLiteralNode}
 * defers instant-resolution.
 */
export interface PeriodLiteralNode {
    readonly type: 'PeriodLiteral';
    readonly raw: string;
}

/**
 * A calendar-arithmetic operation, produced by the type-directed rewrite when a
 * node classifies as `date/datetime/period ± period` (or `−period`). The runtime `compileBinary`
 * is type-blind and numeric, so calendar math (which needs the tz database, non-uniform spans, and
 * a `datetime`'s wall-clock+zone) cannot ride it — this node routes to the injected
 * `CalendarArithmetic` resolver via a single `compileNode` case dispatching on {@link leftKind}.
 * For `leftKind === 'datetime'` the `left` MUST be a field reference or a `DatetimeLiteral` (the raw
 * `wallClock[Zone]` must be recoverable) — enforced at publish.
 */
export interface CalendarOpNode {
    readonly type: 'CalendarOp';
    readonly op: '+' | '-';
    readonly leftKind: 'date' | 'datetime' | 'period'; // field-type:concrete — the node's kind discriminant (a concrete node-contract domain, not re-keyable family dispatch)
    readonly left: ExpressionAST;
    readonly right: ExpressionAST;
}

export interface IdentifierNode {
    readonly type: 'Identifier';
    readonly name: string;
}

export interface MemberNode {
    readonly type: 'Member';
    readonly object: ExpressionAST;
    readonly property: string;
}

export type BinaryOperator =
    | '+' | '-' | '*' | '/' | '%'
    | '==' | '!=' | '<' | '<=' | '>' | '>='
    | 'and' | 'or';

export interface BinaryNode {
    readonly type: 'Binary';
    readonly operator: BinaryOperator;
    readonly left: ExpressionAST;
    readonly right: ExpressionAST;
}

export interface UnaryNode {
    readonly type: 'Unary';
    readonly operator: 'not' | '-';
    readonly operand: ExpressionAST;
}

/**
 * The most links a reverse aggregation's back-reference path may have. Each link is one more
 * probe of the references table nested in the aggregate (and, over rows as they stood at a past
 * instant, one more read of an entity's history); three covers a record reaching its owner
 * through two parents (`withdrawals@account.cash_account`, `lines@order.account.cash_account`),
 * and a path longer than a handful of hops is a data model that wants its own computed field.
 */
export const MAX_BACK_REF_LINKS = 3;

/** The separator of a back-reference path in {@link AggregationNode.backRef}; no field name holds it. */
const BACK_REF_SEPARATOR = '.';

/** The path `links` spells, as {@link AggregationNode.backRef} carries it: a single link is that field's name alone. */
export function backRefOf(links: readonly string[]): string {
    return links.join(BACK_REF_SEPARATOR);
}

/** The fields of a back-reference path, in order: the first is a field of the aggregated entity, the last references the owner. */
export function backRefLinks(backRef: string): readonly string[] {
    return backRef.split(BACK_REF_SEPARATOR);
}

export type AggregationFunction = 'sum' | 'avg' | 'min' | 'max' | 'count';

export interface AggregationNode {
    readonly type: 'Aggregation';
    readonly collection: string;
    readonly fn: AggregationFunction;
    readonly expression?: ExpressionAST;
    readonly filter?: ExpressionAST;
    /**
     * Reverse aggregation back-reference. When set,
     * `collection` is an ENTITY name (not a local `reference[]` field), and
     * `backRef` is the name of a `reference` field on THAT entity
     * pointing back to the owning record — the aggregation counts/sums the rows
     * of `collection` whose `backRef` equals the current record's `id`.
     * Syntax: `apps@client.count()`.
     *
     * It is a PATH of at most {@link MAX_BACK_REF_LINKS} fields joined by `.` when the rows reach
     * the owner through other records: `withdrawals@account.cash_account.sum(amount)` reads the
     * `withdrawals` whose `account` is a record whose `cash_account` is the owner. The first link
     * is a field of `collection`, each next one a field of the entity the one before references,
     * and the last references the owner. Read it with {@link backRefLinks}, never by splitting.
     */
    readonly backRef?: string;
    /**
     * A LOOKUP's root: the name of a `reference` field of the WRITTEN record, written
     * `professional.working_hours@professional.max(closes_at, weekday == weekday(written.starts_at))`.
     * The rows read are those of `collection` whose `backRef` points at the record that reference
     * names — the existing reverse-aggregation keying, on an id the write's payload already holds.
     * Set only together with `backRef`; one hop from the written record, however long the path after it.
     */
    readonly via?: string;
}

export interface CallNode {
    readonly type: 'Call';
    readonly callee: string;
    readonly args: ExpressionAST[];
    /**
     * Stamped by the type-directed rewrite (`analyzeTemporalExpression`) when the
     * resolved overload reads a `datetime` operand's WALL-CLOCK (the datetime-input
     * extractors/casts — `hour(dt)`, `date(dt)`, …). The runtime is type-blind and every
     * temporal engine value is a bare number, so it cannot re-derive whether an extractor's
     * argument was a `date`/`time` (numeric math) or a `datetime` (wall-clock parse); this
     * flag carries that single bit of the publish-time resolution. When set, the runtime
     * compiles the datetime argument to its RAW wall-clock string (field → `ctx.rawDatetime`,
     * literal → its `wallClock`, `now()` → `ctx.instantToWallClock(ctx.clock(), ctx.tenantZone())`)
     * and dispatches to the wall-clock overload. Absent ⇒ the numeric overload (or a non-
     * temporal scalar compiled without the rewrite, e.g. `abs(x)`).
     */
    readonly wallClockOperand?: boolean;
}

export interface ConditionalNode {
    readonly type: 'Conditional';
    readonly test: ExpressionAST;
    readonly consequent: ExpressionAST;
    readonly alternate: ExpressionAST;
}

export interface FieldDependency {
    readonly entity?: string;
    readonly field: string;
    /**
     * Set for a reverse aggregation: the back-reference field on `entity`. Carried by the
     * aggregation's own dependency (`field: '*'`) AND by every field its value and filter read,
     * because there `entity` is an ENTITY name, not a reference field of the owner — without the
     * mark, `transfers@payee.sum(units)` read as navigation through a field named `transfers`.
     */
    readonly backRef?: string;
    /** Set on a lookup's aggregation dependency and the fields it reads: the written record's reference it is rooted at. */
    readonly via?: string;
    /**
     * Set for a field a forward aggregation's value or filter reads: `entity` names its collection
     * and `field` a field of each row, so `lines.sum(units)` does not read as the path `lines.units`,
     * which is a member of a list and reads nothing.
     */
    readonly ofRows?: true;
    /** What a member path names past `entity.field`: a value's member, or a second reference, which publish refuses. */
    readonly beyond?: readonly string[];
}

/**
 * Every datetime literal in `ast`, in document order — the promoted ones a publish holds to their
 * zones. Exhaustive over the node union: a new node kind is a compile error here until its
 * children are walked, so no literal can sit where this does not look.
 */
export function datetimeLiteralsOf(ast: ExpressionAST): DatetimeLiteralNode[] {
    const found: DatetimeLiteralNode[] = [];
    const visit = (node: ExpressionAST): void => {
        switch (node.type) {
        case 'DatetimeLiteral':
            found.push(node);
            return;
        case 'Literal':
        case 'DateLiteral':
        case 'TimeLiteral':
        case 'PeriodLiteral':
        case 'Identifier':
            return;
        case 'Member':
            visit(node.object);
            return;
        case 'CalendarOp':
        case 'Binary':
            visit(node.left);
            visit(node.right);
            return;
        case 'Unary':
            visit(node.operand);
            return;
        case 'Aggregation':
            if (node.expression) visit(node.expression);
            if (node.filter) visit(node.filter);
            return;
        case 'Call':
            for (const arg of node.args) visit(arg);
            return;
        case 'Conditional':
            visit(node.test);
            visit(node.consequent);
            visit(node.alternate);
            return;
        default: {
            const unwalked: never = node;
            throw new Error(`datetimeLiteralsOf: a node kind it does not walk: ${JSON.stringify(unwalked)}`);
        }
        }
    };
    visit(ast);
    return found;
}

/** The aggregation a node is read inside: its collection and, for a reverse one, its back-reference. */
interface CollectionScope {
    readonly collection: string;
    readonly backRef?: string;
    readonly via?: string;
}

/** The root a lookup's filter names the written record by (`written.starts_at`). Reserved at `checks`. */
export const WRITTEN_ROOT = 'written';

export function extractDependencies(ast: ExpressionAST): FieldDependency[] {
    const deps: FieldDependency[] = [];
    const seen = new Set<string>();

    function walk(node: ExpressionAST, scope?: CollectionScope): void {
        switch (node.type) {
        case 'Identifier': {
            // Its own namespace: `lines.qty` as a path is another read than `qty` of the rows of `lines`.
            const key = scope
                ? `@@row:${scope.via !== undefined ? `${scope.via}>` : ''}${scope.collection}${scope.backRef !== undefined ? `@${scope.backRef}` : ''}.${node.name}`
                : node.name;
            if (!seen.has(key)) {
                seen.add(key);
                if (!scope) deps.push({ field: node.name });
                else if (scope.backRef === undefined) deps.push({ entity: scope.collection, field: node.name, ofRows: true });
                else deps.push({ entity: scope.collection, field: node.name, backRef: scope.backRef, ...(scope.via !== undefined ? { via: scope.via } : {}) });
            }
            break;
        }
        case 'Member': {
            const path = flattenMemberPath(node);
            // `written.<field>` inside a lookup's filter is a read of the written record's own field.
            if (path && scope?.backRef !== undefined && path[0] === WRITTEN_ROOT && path.length === 2) {
                const own = path[1] as string;
                if (!seen.has(own)) {
                    seen.add(own);
                    deps.push({ field: own });
                }
            } else if (path) {
                const key = path.join('.');
                if (!seen.has(key)) {
                    seen.add(key);
                    deps.push({ entity: path[0], field: path[1], ...(path.length > 2 ? { beyond: path.slice(2) } : {}) });
                }
            } else {
                walk(node.object, scope);
            }
            break;
        }
        case 'Binary':
        case 'CalendarOp':
            walk(node.left, scope);
            walk(node.right, scope);
            break;
        case 'Unary':
            walk(node.operand, scope);
            break;
        case 'Aggregation': {
            // A lookup's root is a read of the written record's own reference field.
            if (node.via !== undefined && !seen.has(node.via)) {
                seen.add(node.via);
                deps.push({ field: node.via });
            }
            const collKey = `@@agg:${node.via ?? ''}>${node.collection}:${node.backRef ?? ''}`;
            if (!seen.has(collKey)) {
                seen.add(collKey);
                deps.push(node.backRef
                    ? { entity: node.collection, field: '*', backRef: node.backRef, ...(node.via !== undefined ? { via: node.via } : {}) }
                    : { entity: node.collection, field: '*' });
            }
            // The aggregation node IS the scope its value and filter are read in.
            if (node.expression) walk(node.expression, node);
            if (node.filter) walk(node.filter, node);
            break;
        }
        case 'Call':
            for (const arg of node.args) walk(arg, scope);
            break;
        case 'Conditional':
            walk(node.test, scope);
            walk(node.consequent, scope);
            walk(node.alternate, scope);
            break;
        case 'Literal':
        case 'DateLiteral':
        case 'DatetimeLiteral':
        case 'TimeLiteral':
        case 'PeriodLiteral':
            break;
        }
    }

    walk(ast);
    return deps;
}

/**
 * The dotted path of a reference — `Identifier` → `'status'`, `Member` chain →
 * `'persisted.status'`. `null` for anything that is not a pure reference chain.
 *
 * Member chains are STRUCTURAL in this grammar, never opaque dotted tokens, which
 * is what lets narrow sites restrict by scope rather than by grammar. Consumers that genuinely want
 * the flattened string — publish-time lints, related-entity hydration — should use this rather than
 * re-implementing the walk, so there is one definition of what a reference path is.
 */
export function flattenReference(node: ExpressionAST): string | null {
    if (node.type === 'Identifier') return node.name;
    if (node.type !== 'Member') return null;
    const path = flattenMemberPath(node);
    return path ? path.join('.') : null;
}

function flattenMemberPath(node: MemberNode): string[] | null {
    const path: string[] = [node.property];
    let current: ExpressionAST = node.object;
    while (current.type === 'Member') {
        path.unshift(current.property);
        current = current.object;
    }
    if (current.type === 'Identifier') {
        path.unshift(current.name);
        return path;
    }
    return null;
}
