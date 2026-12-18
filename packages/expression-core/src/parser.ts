// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The recursive-descent parser for the unified expression grammar.
 *
 * Implements the grammar verbatim. It emits **8** of `ExpressionAST`'s 13
 * shapes; the five temporal shapes (`DateLiteral`, `DatetimeLiteral`, `TimeLiteral`,
 * `PeriodLiteral`, `CalendarOp`) are never parser output — the type-directed rewrite produces them
 * downstream, which is what keeps all temporal complexity out of the grammar.
 *
 * Three properties of this grammar are load-bearing and each has a gate:
 *
 * - **`not` binds looser than comparison**. Putting `not` in `unary` — the obvious
 *   choice — groups `not a == b` as `(not a) == b`, which type-checks and means the opposite of
 *   what the author wrote. The shipped parser has exactly that defect.
 * - **Comparison is non-associative**. `a < b < c` is rejected, with a message
 *   naming the fix rather than the incidental leftover-token error.
 * - **A `.name` postfix is an aggregation only on two-token lookahead**. See
 *   {@link parsePostfix}.
 */

import type {
    AggregationFunction,
    AggregationNode,
    BinaryOperator,
    ExpressionAST,
} from './expression-ast.js';
import { backRefOf, MAX_BACK_REF_LINKS } from './expression-ast.js';
import { ACTOR_BASE, ACTOR_HAS_ROLE, ACTOR_ROLES_MEMBER } from './scope-profile.js';
import { ExpressionParseError, tokenize, type Token } from './tokenizer.js';

/** `AGGFN` — the five aggregation functions. */
const AGGREGATION_FUNCTIONS: ReadonlySet<string> = new Set(['sum', 'avg', 'min', 'max', 'count']);

const COMPARISON_OPERATORS: ReadonlySet<string> = new Set(['==', '!=', '<', '<=', '>', '>=']);
const ADDITIVE_OPERATORS: ReadonlySet<string> = new Set(['+', '-']);
const MULTIPLICATIVE_OPERATORS: ReadonlySet<string> = new Set(['*', '/', '%']);

/** Words the grammar gives meaning to, so they cannot also be identifiers. */
const LITERAL_KEYWORDS: ReadonlySet<string> = new Set(['true', 'false', 'null']);
const OPERATOR_KEYWORDS: ReadonlySet<string> = new Set(['and', 'or', 'not']);

/** Parse an expression into an `ExpressionAST`. Total and deterministic: same text → same tree. */
export function parseExpression(expr: string): ExpressionAST {
    const trimmed = expr.trim();
    if (trimmed.length === 0) {
        throw new ExpressionParseError('Expression cannot be empty');
    }
    return new Parser(tokenize(trimmed), trimmed).parse();
}

class Parser {
    private pos = 0;

    constructor(private readonly tokens: Token[], private readonly source: string) {}

    // ------------------------------------------------------------------ cursor

    private peek(offset = 0): Token {
        return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
    }

    private advance(): Token {
        const token = this.peek();
        if (token.kind !== 'eof') this.pos++;
        return token;
    }

    private atOp(...values: string[]): boolean {
        const t = this.peek();
        return t.kind === 'op' && values.includes(t.value);
    }

    private atPunct(value: string, offset = 0): boolean {
        const t = this.peek(offset);
        return t.kind === 'punct' && t.value === value;
    }

    private atKeyword(value: string): boolean {
        const t = this.peek();
        return t.kind === 'ident' && t.value === value;
    }

    private expectPunct(value: string, context: string): void {
        if (!this.atPunct(value)) {
            throw new ExpressionParseError(
                `Expected '${value}' ${context} in expression: ${this.source}`,
            );
        }
        this.advance();
    }

    // ------------------------------------------------------------------ grammar

    parse(): ExpressionAST {
        const node = this.parseConditional();
        const rest = this.peek();
        if (rest.kind !== 'eof') {
            throw new ExpressionParseError(
                `Unexpected token '${rest.value}' after expression: ${this.source}`,
            );
        }
        return node;
    }

    /** `conditional := or ( '?' conditional ':' conditional )?` — right-associative. */
    private parseConditional(): ExpressionAST {
        const test = this.parseOr();
        if (!this.atPunct('?')) return test;
        this.advance();
        const consequent = this.parseConditional();
        this.expectPunct(':', 'after the consequent of a conditional');
        const alternate = this.parseConditional();
        return { type: 'Conditional', test, consequent, alternate };
    }

    /** `or := and ( 'or' and )*` */
    private parseOr(): ExpressionAST {
        let left = this.parseAnd();
        while (this.atKeyword('or')) {
            this.advance();
            left = { type: 'Binary', operator: 'or', left, right: this.parseAnd() };
        }
        return left;
    }

    /** `and := not_expr ( 'and' not_expr )*` */
    private parseAnd(): ExpressionAST {
        let left = this.parseNot();
        while (this.atKeyword('and')) {
            this.advance();
            left = { type: 'Binary', operator: 'and', left, right: this.parseNot() };
        }
        return left;
    }

    /**
     * `not_expr := 'not' not_expr | comparison`
     *
     * `not` sits HERE, below `and`/`or` and **above** comparison, so `not a == b` groups as
     * `not (a == b)`.
     */
    private parseNot(): ExpressionAST {
        if (this.atKeyword('not')) {
            this.advance();
            return { type: 'Unary', operator: 'not', operand: this.parseNot() };
        }
        return this.parseComparison();
    }

    /**
     * `comparison := additive ( CMP additive )?` — at most ONE operator.
     *
     * A second comparison operator gets a directed message naming the parenthesisation fix. Simply
     * leaving it unconsumed would surface as the incidental `Unexpected token '<' after expression`,
     * which tells the author nothing about what to do.
     */
    private parseComparison(): ExpressionAST {
        const left = this.parseAdditive();
        if (!(this.peek().kind === 'op' && COMPARISON_OPERATORS.has(this.peek().value))) {
            return left;
        }
        const operator = this.advance().value as BinaryOperator;
        const right = this.parseAdditive();

        if (this.peek().kind === 'op' && COMPARISON_OPERATORS.has(this.peek().value)) {
            const second = this.peek().value;
            throw new ExpressionParseError(
                `Chained comparison '${operator}' ... '${second}' is not allowed in expression: `
                + `${this.source}. Comparison is non-associative — write the two comparisons `
                + `explicitly and join them, e.g. '(a ${operator} b) and (b ${second} c)'.`,
            );
        }
        return { type: 'Binary', operator, left, right };
    }

    /** `additive := multiplicative ( ('+' | '-') multiplicative )*` */
    private parseAdditive(): ExpressionAST {
        let left = this.parseMultiplicative();
        while (this.peek().kind === 'op' && ADDITIVE_OPERATORS.has(this.peek().value)) {
            const operator = this.advance().value as BinaryOperator;
            left = { type: 'Binary', operator, left, right: this.parseMultiplicative() };
        }
        return left;
    }

    /** `multiplicative := unary ( ('*' | '/' | '%') unary )*` */
    private parseMultiplicative(): ExpressionAST {
        let left = this.parseUnary();
        while (this.peek().kind === 'op' && MULTIPLICATIVE_OPERATORS.has(this.peek().value)) {
            const operator = this.advance().value as BinaryOperator;
            left = { type: 'Binary', operator, left, right: this.parseUnary() };
        }
        return left;
    }

    /**
     * `unary := '-' unary | postfix`
     *
     * **A negative constant stays `Unary{'-', Literal(n)}` — it is NOT folded into `Literal(-n)`.**
     * This reverses the original design, which specified the fold; execution established
     * that the shipped dialect emits `Unary`, and the design pre-committed that in that case the fold
     * yields rather than the parse-equivalence gate.
     *
     * **The representation is load-bearing — do not "clean this up" later.** The type-directed
     * temporal rewrite matches on BINARY SIBLINGS, so turning `x > -1`'s right operand from a
     * `Unary` into a `Literal` changes what the sibling *is*. That breaks sibling matching without
     * breaking a single type check, which is precisely the failure class that would survive review.
     * `-1` and `-(1)` therefore produce the identical tree.
     */
    private parseUnary(): ExpressionAST {
        if (this.atOp('-')) {
            this.advance();
            return { type: 'Unary', operator: '-', operand: this.parseUnary() };
        }
        return this.parsePostfix();
    }

    /**
     * ```
     * postfix := primary ( '.' IDENT
     *                    | '.' AGGFN '(' aggargs? ')'
     *                    | '@' IDENT '.' AGGFN '(' aggargs? ')' )*
     * ```
     *
     * **The two-token lookahead.** A `.name` postfix is an aggregation
     * if and only if `name ∈ AGGFN` **and the token after it is `(`**. Otherwise it is a member
     * access. Both readings ship today — `client.count` is a `Member`, `line_items.count()` is an
     * `Aggregation` — and this rule is the only thing that lets them coexist. Without it the five
     * aggregation names would have to be reserved, and a shipped demo contract declares a
     * field named `year`, so reserving the function names is not available.
     */
    private parsePostfix(): ExpressionAST {
        let node = this.parsePrimary();

        for (;;) {
            if (this.atPunct('.')) {
                const nameToken = this.peek(1);
                if (node.type === 'Identifier' && node.name === ACTOR_BASE
                    && nameToken.kind === 'ident' && nameToken.value === ACTOR_HAS_ROLE && this.atPunct('(', 2)) {
                    this.advance(); // '.'
                    this.advance(); // 'has_role'
                    const args = this.parseCallArguments(`${ACTOR_BASE}.${ACTOR_HAS_ROLE}`);
                    if (args.length !== 1) {
                        throw new ExpressionParseError(
                            `${ACTOR_BASE}.${ACTOR_HAS_ROLE}(role) takes exactly one role name, in: ${this.source}`,
                        );
                    }
                    // One mechanism for set membership: `actor.has_role(r)` IS `contains(actor.roles, r)`.
                    node = { type: 'Call', callee: 'contains', args: [{ type: 'Member', object: node, property: ACTOR_ROLES_MEMBER }, args[0] as ExpressionAST] };
                    continue;
                }
                const isAggregation = nameToken.kind === 'ident'
                    && AGGREGATION_FUNCTIONS.has(nameToken.value)
                    && this.atPunct('(', 2);

                if (!isAggregation) {
                    this.advance(); // '.'
                    const property = this.advance();
                    if (property.kind !== 'ident') {
                        throw new ExpressionParseError(
                            `Expected a field name after '.' in expression: ${this.source}`,
                        );
                    }
                    node = { type: 'Member', object: node, property: property.value };
                    continue;
                }

                this.advance(); // '.'
                const fn = this.advance().value as AggregationFunction;
                node = this.finishAggregation(this.collectionNameOf(node, fn), fn, undefined);
                continue;
            }

            if (this.atPunct('@')) {
                this.advance(); // '@'
                const links = [this.advance()];
                if (links[0].kind !== 'ident') {
                    throw new ExpressionParseError(
                        `Expected a back-reference field name after '@' in expression: ${this.source}`,
                    );
                }
                // A chain: every `.name` not followed by `(` is one more link. The aggregation function
                // is the `.name(` that ends it, the same two-token lookahead a member access uses.
                while (this.atPunct('.') && this.peek(1).kind === 'ident' && !this.atPunct('(', 2)) {
                    this.advance(); // '.'
                    links.push(this.advance());
                }
                if (links.length > MAX_BACK_REF_LINKS) {
                    throw new ExpressionParseError(
                        `A reverse aggregation follows at most ${MAX_BACK_REF_LINKS} reference links after '@', `
                        + `'@${backRefOf(links.map((t) => t.value))}' has ${links.length}, in: ${this.source}`,
                    );
                }
                const backRef = backRefOf(links.map((t) => t.value));
                this.expectPunct('.', 'after a reverse-aggregation back-reference');
                const fnToken = this.advance();
                if (fnToken.kind !== 'ident' || !AGGREGATION_FUNCTIONS.has(fnToken.value)) {
                    throw new ExpressionParseError(
                        `Expected one of ${[...AGGREGATION_FUNCTIONS].join(', ')} after `
                        + `'@${backRef}.' in expression: ${this.source}`,
                    );
                }
                const fn = fnToken.value as AggregationFunction;
                const { via, collection } = this.reverseRootOf(node, fn);
                node = this.finishAggregation(collection, fn, backRef, via);
                continue;
            }

            return node;
        }
    }

    /**
     * An `AggregationNode` carries its collection as a NAME, so the base must be a bare identifier.
     * `a.b.count()` has no representation in the AST — the shipped parser silently emitted
     * `Member{a, '__agg_0__'}` (its internal placeholder leaking into the tree). Rejecting it is
     * both correct and a strictly better diagnostic.
     */
    private collectionNameOf(node: ExpressionAST, fn: AggregationFunction): string {
        if (node.type !== 'Identifier') {
            throw new ExpressionParseError(
                `Aggregation '${fn}()' must be applied directly to a collection field, not to a `
                + `${node.type} expression, in: ${this.source}`,
            );
        }
        return node.name;
    }

    /**
     * The root of a reverse aggregation: a bare entity name (keyed on this record), or ONE hop —
     * `<reference>.<entity>` — a lookup's root. A longer chain is refused here, naming why.
     */
    private reverseRootOf(node: ExpressionAST, fn: AggregationFunction): { via?: string; collection: string } {
        if (node.type === 'Member' && node.object.type === 'Identifier') {
            return { via: node.object.name, collection: node.property };
        }
        if (node.type === 'Member') {
            throw new ExpressionParseError(
                `A lookup is rooted at ONE reference of the written record (<reference>.<entity>@<back>.${fn}()), `
                + `never a chain of hops, in: ${this.source}`,
            );
        }
        return { collection: this.collectionNameOf(node, fn) };
    }

    /** `'(' aggargs? ')'` where `aggargs := conditional ( ',' conditional )?` — value then filter. */
    private finishAggregation(
        collection: string,
        fn: AggregationFunction,
        backRef: string | undefined,
        via?: string,
    ): AggregationNode {
        this.expectPunct('(', `after '${fn}'`);
        let expression: ExpressionAST | undefined;
        let filter: ExpressionAST | undefined;

        if (!this.atPunct(')')) {
            expression = this.parseConditional();
            if (this.atPunct(',')) {
                this.advance();
                filter = this.parseConditional();
            }
        }
        if (this.atPunct(',')) {
            throw new ExpressionParseError(
                `Aggregation '${fn}()' takes at most a value and a filter argument, in: ${this.source}`,
            );
        }
        this.expectPunct(')', `to close '${fn}('`);

        return {
            type: 'Aggregation',
            collection,
            fn,
            ...(expression !== undefined ? { expression } : {}),
            ...(filter !== undefined ? { filter } : {}),
            ...(backRef !== undefined ? { backRef } : {}),
            ...(via !== undefined ? { via } : {}),
        };
    }

    /**
     * ```
     * primary := NUMBER | STRING | BOOLEAN | 'null'
     *          | IDENT | IDENT '(' args? ')'
     *          | '(' conditional ')'
     * ```
     */
    private parsePrimary(): ExpressionAST {
        // `token.kind === 'string'` below is a LEXICAL discriminant over the closed token domain
        // (`number | string | ident | op | punct | eof`), not field-type dispatch. It coincides
        // with a field-type name by spelling only: there is no registry metadatum that could
        // replace "did the lexer produce a string literal here", and the grammar has no access to
        // field types at all — typing happens downstream, in the type-directed rewrite.
        const token = this.peek();

        // field-type:concrete-begin — TOKEN kinds, not field types (see the note above)
        if (token.kind === 'number') {
            this.advance();
            return { type: 'Literal', value: Number(token.value) };
        }
        if (token.kind === 'string') {
            this.advance();
            return { type: 'Literal', value: token.value };
        }
        // field-type:concrete-end
        if (this.atPunct('(')) {
            this.advance();
            const inner = this.parseConditional();
            this.expectPunct(')', 'to close a parenthesised expression');
            return inner;
        }
        if (token.kind === 'ident') {
            this.advance();
            if (LITERAL_KEYWORDS.has(token.value)) {
                return {
                    type: 'Literal',
                    value: token.value === 'null' ? null : token.value === 'true',
                };
            }
            if (OPERATOR_KEYWORDS.has(token.value)) {
                throw new ExpressionParseError(
                    `'${token.value}' is a reserved word and cannot be used as a value, in: ${this.source}`,
                );
            }
            if (this.atPunct('(')) {
                return { type: 'Call', callee: token.value, args: this.parseCallArguments(token.value) };
            }
            return { type: 'Identifier', name: token.value };
        }

        throw new ExpressionParseError(
            token.kind === 'eof'
                ? `Unexpected end of expression: ${this.source}`
                : `Unexpected token '${token.value}' in expression: ${this.source}`,
        );
    }

    /** `'(' args? ')'` where `args := conditional ( ',' conditional )*` */
    private parseCallArguments(callee: string): ExpressionAST[] {
        this.expectPunct('(', `after '${callee}'`);
        const args: ExpressionAST[] = [];
        if (!this.atPunct(')')) {
            args.push(this.parseConditional());
            while (this.atPunct(',')) {
                this.advance();
                args.push(this.parseConditional());
            }
        }
        this.expectPunct(')', `to close '${callee}('`);
        return args;
    }
}
