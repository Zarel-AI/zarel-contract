// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What an event rule's `condition` reads, asked of its parsed expression: the dotted `event.`
 * identifiers it uses, whether it reads a bare name, and the identifier/literal pairs it compares.
 * Read by the publish validator and by the rule schema, which both refuse what a condition cannot
 * mean at runtime.
 */

import { flattenReference, parseExpression, type ExpressionAST } from '@zarel-ai/expression-core';

/**
 * Walk a rule condition's AST (across `&&`/`||`/`!`/nested trees), visiting every node. A
 * condition that fails to parse yields nothing — parseability is belted separately (L2
 * write-seam) — so this lint never masks or double-reports a malformed expression.
 */
function walkCondition(condition: string, visit: (node: ExpressionAST) => void): void {
    let ast: ExpressionAST;
    try {
        ast = parseExpression(condition);
    } catch {
        return;
    }
    const walk = (node: ExpressionAST): void => {
        visit(node);
        if (node.type === 'Binary') {
            walk(node.left);
            walk(node.right);
        } else if (node.type === 'Unary') {
            walk(node.operand);
        } else if (node.type === 'Conditional') {
            walk(node.test);
            walk(node.consequent);
            walk(node.alternate);
        } else if (node.type === 'Call') {
            for (const arg of node.args) walk(arg);
        }
    };
    walk(ast);
}

/**
 * Every dotted `event.<field>` identifier used anywhere in a condition. The runtime
 * evaluator fails closed for ANY `event.` prefix (it splits on `.` and resolves `event`
 * as a related entity that isn't in the condition context), so all of them silently
 * never-match — not just `event.flow`.
 */
export function dottedEventIdentifiers(condition: string): string[] {
    const ids: string[] = [];
    walkCondition(condition, (node) => {
        // Member chains are structural now, so `event.flow` is Member{Identifier(event),'flow'} —
        // flattened here because this lint reasons about the dotted path.
        const path = flattenReference(node);
        if (path !== null && path.startsWith('event.')) ids.push(path);
    });
    return ids;
}

/** Whether a condition reads `name` as a bare identifier anywhere. */
export function readsBareIdentifier(condition: string, name: string): boolean {
    let found = false;
    walkCondition(condition, (node) => {
        if (node.type === 'Identifier' && node.name === name) found = true;
    });
    return found;
}

/**
 * Every `{ id, literal }` from an `==` OR `!=` comparison of a bare identifier against a
 * string literal, anywhere in a condition. Order-agnostic (`<id> == 'x'` and `'x' == <id>`
 * both match). Covers all comparison forms so the flow-name lint isn't limited to `==`.
 */
export function comparisonPairs(condition: string): Array<{ id: string; literal: string }> {
    const pairs: Array<{ id: string; literal: string }> = [];
    walkCondition(condition, (node) => {
        if (node.type !== 'Binary' || (node.operator !== '==' && node.operator !== '!=')) return;
        const pair = comparisonPair(node.left, node.right);
        if (pair) pairs.push(pair);
    });
    return pairs;
}

/** For a comparison node, return `{ id, literal }` iff one side is an identifier and the
 *  other a string literal; otherwise `undefined`. */
function comparisonPair(left: ExpressionAST, right: ExpressionAST): { id: string; literal: string } | undefined {
    const asId = (n: ExpressionAST): string | null => (n.type === 'Identifier' ? n.name : null);
    const asStr = (n: ExpressionAST): string | null =>
        (n.type === 'Literal' && typeof n.value === 'string' ? n.value : null);

    const l = asId(left), rs = asStr(right);
    if (l !== null && rs !== null) return { id: l, literal: rs };
    const r = asId(right), ls = asStr(left);
    if (r !== null && ls !== null) return { id: r, literal: ls };
    return undefined;
}
