// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A field's `unique: { where }` as the CLOSED predicate tree a database trigger evaluates.
 *
 * The trigger that keeps `runtime."records/unique"` cannot run the expression engine, and SQL built
 * from a contract's text would be an injection surface, so the `where` is lowered here, at publish,
 * to a tree of a fixed vocabulary — `and` / `or` / `not` over `<stored field> (==|!=) <literal>` —
 * and the trigger reads it with one function that builds no SQL (`runtime.unique_where_holds`).
 * Anything outside that vocabulary is refused naming the construct: it would otherwise publish and
 * be unevaluable where a record is written. One lowering: the publish judges it and stores its result.
 *
 * A field a record does not hold reads as `null`, as the engine reads it, so `state != "x"` holds
 * for a record with no `state`. The two-valued reading is the function's: no row is ever neither.
 */

import { ownValue, ValidationError } from '@zarel-ai/core';
import type { ExpressionAST } from '@zarel-ai/expression-core';
import { parseExpression } from '@zarel-ai/expression-core';
import { uniqueWhereOf } from '@zarel-ai/contract-model/field-types';
import type { ValidatableEntity } from './expression-validator.js';

/** A literal a stored field is compared with. */
export type UniqueLiteral = string | number | boolean | null;

/** The predicate tree stored in `contract."entities/fields".unique_claim`. */
export type UniqueClaim =
    | { readonly op: 'and' | 'or'; readonly args: readonly UniqueClaim[] }
    | { readonly op: 'not'; readonly arg: UniqueClaim }
    | { readonly op: 'eq' | 'ne'; readonly field: string; readonly value: UniqueLiteral };

/** The most nodes a claim may hold — each `and` / `or` / `not` and each comparison is one: a bound on what a trigger walks on every write of the entity. */
const MAX_UNIQUE_CLAIM_NODES = 32;

/** What {@link lowerUniqueWhere} answers. */
export type UniqueWhereLowering =
    | { readonly kind: 'lowered'; readonly claim: UniqueClaim }
    /** `where` does not parse: the site table reports what the parser said. */
    | { readonly kind: 'unparsed' }
    /** `where` parses and says something a trigger cannot evaluate. */
    | { readonly kind: 'refused'; readonly why: string };

const LITERAL_TYPE_OF_FIELD: Readonly<Record<string, 'string' | 'number' | 'boolean'>> = {
    string: 'string', enum: 'string', number: 'number', boolean: 'boolean',
};

/**
 * Lower `where`, declared on a field of `owner`, to its claim. Without `owner` only the SHAPE is
 * judged — what a writer storing a `where` the publish already judged needs; the publish passes the
 * owner, which adds what each field may be (stored, scalar, of the literal's type).
 */
export function lowerUniqueWhere(where: string, owner?: ValidatableEntity): UniqueWhereLowering {
    let ast: ExpressionAST;
    try {
        ast = parseExpression(where);
    } catch {
        return { kind: 'unparsed' };
    }
    let nodes = 0;
    const refuse = (why: string): { kind: 'refused'; why: string } => ({ kind: 'refused', why });
    const lower = (node: ExpressionAST): UniqueClaim | { kind: 'refused'; why: string } => {
        nodes += 1;
        if (nodes > MAX_UNIQUE_CLAIM_NODES) return refuse(`it is longer than ${MAX_UNIQUE_CLAIM_NODES} nodes (each and / or / not and each comparison is one)`);
        if (node.type === 'Binary' && (node.operator === 'and' || node.operator === 'or')) {
            const left = lower(node.left);
            if ('kind' in left) return left;
            const right = lower(node.right);
            if ('kind' in right) return right;
            return { op: node.operator, args: [left, right] };
        }
        if (node.type === 'Unary' && node.operator === 'not') {
            const arg = lower(node.operand);
            return 'kind' in arg ? arg : { op: 'not', arg };
        }
        if (node.type === 'Binary' && (node.operator === '==' || node.operator === '!=')) {
            const [subject, literal] = node.right.type === 'Literal' ? [node.left, node.right] : [node.right, node.left];
            if (literal.type !== 'Literal') {
                return subject.type === 'Identifier'
                    ? refuse(`'${subject.name} ${node.operator}' must compare with a literal: a string, a number, a boolean or null`)
                    : refuse(`'${node.operator}' must compare a field with a literal: a string, a number, a boolean or null`);
            }
            if (subject.type !== 'Identifier') return refuse(`${describe(subject)} is not one of: and, or, not, and a field ==/!= a literal`);
            const field = subject;
            if (typeof literal.value === 'number' && !Number.isFinite(literal.value)) return refuse(`'${field.name} ${node.operator}' compares with a number that is not finite`);
            if (owner === undefined) return { op: node.operator === '==' ? 'eq' : 'ne', field: field.name, value: literal.value };
            const declared = owner.fields.find((f) => f.name === field.name);
            if (declared === undefined) return refuse(`'${field.name}' is not a field of '${owner.name}'`);
            if (declared.personal === true || declared.compute?.strategy === 'read') {
                return refuse(`'${field.name}' is ${declared.personal === true ? 'personal — sealed outside the record\'s data' : 'computed when a record is read — never stored'}`);
            }
            const kind = ownValue(LITERAL_TYPE_OF_FIELD, declared.type);
            if (kind === undefined) return refuse(`'${field.name}' is a '${declared.type}' field: only a string, enum, number or boolean field is compared here`);
            if (literal.value !== null && typeof literal.value !== kind) {
                return refuse(`'${field.name}' is a '${declared.type}' field, compared with a ${typeof literal.value}`);
            }
            return { op: node.operator === '==' ? 'eq' : 'ne', field: field.name, value: literal.value };
        }
        return refuse(`${describe(node)} is not one of: and, or, not, and a field ==/!= a literal`);
    };
    const claim = lower(ast);
    return 'kind' in claim ? claim : { kind: 'lowered', claim };
}

function describe(node: ExpressionAST): string {
    switch (node.type) {
    case 'Call': return `the call '${node.callee}()'`;
    case 'Member': return 'a navigation';
    case 'Identifier': return `the bare field '${node.name}'`;
    case 'Literal': return 'a bare literal';
    case 'Binary': return `the operator '${node.operator}'`;
    case 'Aggregation': return 'an aggregation';
    case 'Conditional': return 'a conditional';
    default: return `a ${node.type}`;
    }
}

/**
 * The claim a field's `constraints` store (`unique_claim`): the lowered `unique: { where }`, or `null`
 * for an unconditional `unique` and for none. The one derivation every writer of a field's constraints
 * calls, so the column cannot say something the declaration does not. A `where` the publish would have
 * refused is a fault of the writer's caller and throws.
 */
export function uniqueClaimOf(constraints: unknown): UniqueClaim | null {
    const where = uniqueWhereOf(constraints);
    if (where === undefined) return null;
    const lowered = lowerUniqueWhere(where);
    if (lowered.kind === 'lowered') return lowered.claim;
    throw new ValidationError([`unique where '${where}' is not a claim a trigger can evaluate: ${lowered.kind === 'refused' ? lowered.why : 'it does not parse'}`]);
}
