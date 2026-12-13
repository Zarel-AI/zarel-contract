// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Expression parser tests (ADR-0056).
 * Validates DSL string → AST conversion and dependency extraction.
 */
import {
    parseExpression,
    extractDependencies,
    ExpressionParseError,
} from '@zarel-ai/expression-core';

describe('Expression Parser', () => {
    // ================================================================
    // Literals
    // ================================================================
    describe('literals', () => {
        it('should parse number literal', () => {
            const ast = parseExpression('42');
            expect(ast).toEqual({ type: 'Literal', value: 42 });
        });

        it('should parse negative number literal', () => {
            const ast = parseExpression('-5');
            expect(ast.type).toBe('Unary');
            if (ast.type === 'Unary') {
                expect(ast.operator).toBe('-');
                expect(ast.operand).toEqual({ type: 'Literal', value: 5 });
            }
        });

        it('should parse decimal literal', () => {
            const ast = parseExpression('3.14');
            expect(ast).toEqual({ type: 'Literal', value: 3.14 });
        });

        it('should parse boolean true', () => {
            const ast = parseExpression('true');
            expect(ast).toEqual({ type: 'Literal', value: true });
        });

        it('should parse boolean false', () => {
            const ast = parseExpression('false');
            expect(ast).toEqual({ type: 'Literal', value: false });
        });
    });

    // ================================================================
    // Field references (identifiers)
    // ================================================================
    describe('field references', () => {
        it('should parse simple field reference', () => {
            const ast = parseExpression('quantity');
            expect(ast).toEqual({ type: 'Identifier', name: 'quantity' });
        });

        it('should parse snake_case field reference', () => {
            const ast = parseExpression('unit_price');
            expect(ast).toEqual({ type: 'Identifier', name: 'unit_price' });
        });
    });

    // ================================================================
    // Arithmetic expressions
    // ================================================================
    describe('arithmetic', () => {
        it('should parse multiplication', () => {
            const ast = parseExpression('quantity * unit_price');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('*');
                expect(ast.left).toEqual({ type: 'Identifier', name: 'quantity' });
                expect(ast.right).toEqual({ type: 'Identifier', name: 'unit_price' });
            }
        });

        it('should parse addition', () => {
            const ast = parseExpression('subtotal + tax');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('+');
            }
        });

        it('should parse subtraction', () => {
            const ast = parseExpression('total - discount');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('-');
            }
        });

        it('should parse division', () => {
            const ast = parseExpression('total / count');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('/');
            }
        });

        it('should respect operator precedence', () => {
            const ast = parseExpression('a + b * c');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('+');
                expect(ast.left).toEqual({ type: 'Identifier', name: 'a' });
                expect(ast.right.type).toBe('Binary');
                if (ast.right.type === 'Binary') {
                    expect(ast.right.operator).toBe('*');
                }
            }
        });

        it('should handle parenthesized expressions', () => {
            const ast = parseExpression('(a + b) * c');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('*');
                expect(ast.left.type).toBe('Binary');
                if (ast.left.type === 'Binary') {
                    expect(ast.left.operator).toBe('+');
                }
            }
        });
    });

    // ================================================================
    // Comparison and logical operators
    // ================================================================
    describe('comparison and logical', () => {
        it('should parse equality comparison', () => {
            const ast = parseExpression('status == "active"');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('==');
            }
        });

        /*
         * ADR-0137 replaced these two tests' subject rather than their intent.
         *
         * They used to assert that `||`/`&&` were NORMALIZED to `or`/`and` before expr-eval saw
         * them — a workaround, because expr-eval reads `||` as STRING CONCATENATION at higher
         * precedence than comparison, which mis-grouped `a == b || c < d` and was the origin of the
         * plan-cap regression. With expr-eval deleted, that failure mode no longer exists to guard
         * against: the grammar has one `or`, at one precedence.
         *
         * What remains worth asserting is the MIGRATION contract — the symbolic forms are lexed
         * solely so they can be refused by name (FR-002). The grouping these tests cared about is
         * pinned, on the keyword form, by QI-008's precedence gate.
         */
        it('refuses `||` and names the keyword replacement', () => {
            expect(() => parseExpression('max_apps == null || app_count < max_apps'))
                .toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/use 'or' instead of '\|\|'/)]) }));
        });

        it('refuses `&&` and names the keyword replacement', () => {
            expect(() => parseExpression('a > 1 && b < 2')).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/use 'and' instead of '&&'/)]) }));
        });

        it('groups the keyword form with `or` at the root (the plan-cap shape)', () => {
            const ast = parseExpression('max_apps == null or app_count < max_apps');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('or');
                expect(ast.left).toMatchObject({ type: 'Binary', operator: '==' });
                expect(ast.right).toMatchObject({ type: 'Binary', operator: '<' });
            }
        });

        it('leaves `||` inside a string literal untouched', () => {
            const ast = parseExpression('sep == "a||b"');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('==');
                expect(ast.right).toEqual({ type: 'Literal', value: 'a||b' });
            }
        });

        it('should parse greater-than comparison', () => {
            const ast = parseExpression('amount > 100');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('>');
                expect(ast.left).toEqual({ type: 'Identifier', name: 'amount' });
                expect(ast.right).toEqual({ type: 'Literal', value: 100 });
            }
        });

        it('should parse logical and', () => {
            const ast = parseExpression('a and b');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('and');
            }
        });

        it('should parse logical or', () => {
            const ast = parseExpression('a or b');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('or');
            }
        });

        it('should parse not operator', () => {
            const ast = parseExpression('not active');
            expect(ast.type).toBe('Unary');
            if (ast.type === 'Unary') {
                expect(ast.operator).toBe('not');
                expect(ast.operand).toEqual({ type: 'Identifier', name: 'active' });
            }
        });
    });

    // ================================================================
    // Dot navigation (member access)
    // ================================================================
    describe('dot navigation', () => {
        it('should parse single-level member access', () => {
            const ast = parseExpression('menu_item.price');
            expect(ast.type).toBe('Member');
            if (ast.type === 'Member') {
                expect(ast.object).toEqual({ type: 'Identifier', name: 'menu_item' });
                expect(ast.property).toBe('price');
            }
        });

        it('should parse navigation in arithmetic expression', () => {
            const ast = parseExpression('menu_item.price * quantity');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('*');
                expect(ast.left.type).toBe('Member');
            }
        });
    });

    // ================================================================
    // Aggregations
    // ================================================================
    describe('aggregations', () => {
        it('should parse sum aggregation', () => {
            const ast = parseExpression('line_items.sum(amount)');
            expect(ast.type).toBe('Aggregation');
            if (ast.type === 'Aggregation') {
                expect(ast.collection).toBe('line_items');
                expect(ast.fn).toBe('sum');
                expect(ast.expression).toEqual({ type: 'Identifier', name: 'amount' });
                expect(ast.filter).toBeUndefined();
            }
        });

        it('should parse count aggregation without args', () => {
            const ast = parseExpression('line_items.count()');
            expect(ast.type).toBe('Aggregation');
            if (ast.type === 'Aggregation') {
                expect(ast.collection).toBe('line_items');
                expect(ast.fn).toBe('count');
                expect(ast.expression).toBeUndefined();
                expect(ast.backRef).toBeUndefined();
            }
        });

        it('should parse a reverse aggregation (collection@backRef.fn())', () => {
            const ast = parseExpression('apps@client.count()');
            expect(ast.type).toBe('Aggregation');
            if (ast.type === 'Aggregation') {
                expect(ast.collection).toBe('apps');
                expect(ast.backRef).toBe('client');
                expect(ast.fn).toBe('count');
                expect(ast.expression).toBeUndefined();
            }
        });

        it('should parse a reverse aggregation with an inner filter', () => {
            const ast = parseExpression('apps@client.sum(seats, status == "active")');
            expect(ast.type).toBe('Aggregation');
            if (ast.type === 'Aggregation') {
                expect(ast.collection).toBe('apps');
                expect(ast.backRef).toBe('client');
                expect(ast.fn).toBe('sum');
                expect(ast.expression).toBeDefined();
                expect(ast.filter).toBeDefined();
            }
        });

        it('should parse avg aggregation', () => {
            const ast = parseExpression('reviews.avg(rating)');
            expect(ast.type).toBe('Aggregation');
            if (ast.type === 'Aggregation') {
                expect(ast.fn).toBe('avg');
                expect(ast.collection).toBe('reviews');
            }
        });

        it('should parse min aggregation', () => {
            const ast = parseExpression('bids.min(amount)');
            expect(ast.type).toBe('Aggregation');
            if (ast.type === 'Aggregation') {
                expect(ast.fn).toBe('min');
            }
        });

        it('should parse max aggregation', () => {
            const ast = parseExpression('bids.max(amount)');
            expect(ast.type).toBe('Aggregation');
            if (ast.type === 'Aggregation') {
                expect(ast.fn).toBe('max');
            }
        });

        it('should parse filtered aggregation', () => {
            const ast = parseExpression('line_items.sum(amount, status == "active")');
            expect(ast.type).toBe('Aggregation');
            if (ast.type === 'Aggregation') {
                expect(ast.collection).toBe('line_items');
                expect(ast.fn).toBe('sum');
                expect(ast.expression).toBeDefined();
                expect(ast.filter).toBeDefined();
                if (ast.filter && ast.filter.type === 'Binary') {
                    expect(ast.filter.operator).toBe('==');
                }
            }
        });
    });

    // ================================================================
    // Embedded aggregations (Finding #3)
    // ================================================================
    describe('embedded aggregations', () => {
        it('should parse aggregation multiplied by scalar', () => {
            const ast = parseExpression('line_items.sum(amount) * 1.1');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('*');
                expect(ast.left.type).toBe('Aggregation');
                expect(ast.right).toEqual({ type: 'Literal', value: 1.1 });
            }
        });

        it('should parse aggregation plus field', () => {
            const ast = parseExpression('line_items.sum(amount) + shipping');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('+');
                expect(ast.left.type).toBe('Aggregation');
                expect(ast.right).toEqual({ type: 'Identifier', name: 'shipping' });
            }
        });

        it('should parse two aggregations in arithmetic', () => {
            const ast = parseExpression('line_items.sum(amount) / line_items.count()');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('/');
                expect(ast.left.type).toBe('Aggregation');
                expect(ast.right.type).toBe('Aggregation');
                if (ast.left.type === 'Aggregation') {
                    expect(ast.left.fn).toBe('sum');
                }
                if (ast.right.type === 'Aggregation') {
                    expect(ast.right.fn).toBe('count');
                }
            }
        });

        it('should parse aggregation in conditional', () => {
            const ast = parseExpression('line_items.count() > 0 ? line_items.avg(price) : 0');
            expect(ast.type).toBe('Conditional');
            if (ast.type === 'Conditional') {
                expect(ast.test.type).toBe('Binary');
                if (ast.test.type === 'Binary') {
                    expect(ast.test.left.type).toBe('Aggregation');
                }
                expect(ast.consequent.type).toBe('Aggregation');
                expect(ast.alternate).toEqual({ type: 'Literal', value: 0 });
            }
        });

        it('should extract dependencies from embedded aggregation', () => {
            const ast = parseExpression('line_items.sum(amount) + shipping');
            const deps = extractDependencies(ast);
            expect(deps).toEqual(
                expect.arrayContaining([
                    { entity: 'line_items', field: '*' },
                    { entity: 'line_items', field: 'amount', ofRows: true },
                    { field: 'shipping' },
                ]),
            );
            expect(deps).toHaveLength(3);
        });

        it('should parse aggregation with complex inner expression in arithmetic', () => {
            const ast = parseExpression('line_items.sum(qty * price) * tax_rate');
            expect(ast.type).toBe('Binary');
            if (ast.type === 'Binary') {
                expect(ast.operator).toBe('*');
                expect(ast.left.type).toBe('Aggregation');
                if (ast.left.type === 'Aggregation') {
                    expect(ast.left.expression?.type).toBe('Binary');
                }
                expect(ast.right).toEqual({ type: 'Identifier', name: 'tax_rate' });
            }
        });
    });

    // ================================================================
    // Conditional (ternary)
    // ================================================================
    describe('conditional', () => {
        it('should parse ternary expression', () => {
            const ast = parseExpression('quantity > 10 ? quantity * 0.9 : quantity');
            expect(ast.type).toBe('Conditional');
            if (ast.type === 'Conditional') {
                expect(ast.test.type).toBe('Binary');
                expect(ast.consequent.type).toBe('Binary');
                expect(ast.alternate.type).toBe('Identifier');
            }
        });
    });

    // ================================================================
    // Error handling
    // ================================================================
    describe('error handling', () => {
        it('should throw ExpressionParseError for empty expression', () => {
            expect(() => parseExpression('')).toThrow(ExpressionParseError);
            expect(() => parseExpression('  ')).toThrow(ExpressionParseError);
        });

        it('should throw ExpressionParseError for invalid syntax', () => {
            expect(() => parseExpression('+ +')).toThrow(ExpressionParseError);
        });
    });

    // ================================================================
    // Dependency extraction
    // ================================================================
    describe('extractDependencies', () => {
        it('should extract local field references', () => {
            const ast = parseExpression('quantity * unit_price');
            const deps = extractDependencies(ast);
            expect(deps).toEqual(
                expect.arrayContaining([
                    { field: 'quantity' },
                    { field: 'unit_price' },
                ]),
            );
            expect(deps).toHaveLength(2);
        });

        it('should extract navigation dependencies', () => {
            const ast = parseExpression('menu_item.price * quantity');
            const deps = extractDependencies(ast);
            expect(deps).toEqual(
                expect.arrayContaining([
                    { entity: 'menu_item', field: 'price' },
                    { field: 'quantity' },
                ]),
            );
        });

        it('should extract aggregation dependencies', () => {
            const ast = parseExpression('line_items.sum(amount)');
            const deps = extractDependencies(ast);
            expect(deps).toEqual(
                expect.arrayContaining([
                    { entity: 'line_items', field: '*' },
                    { entity: 'line_items', field: 'amount', ofRows: true },
                ]),
            );
        });

        it('should deduplicate dependencies', () => {
            const ast = parseExpression('quantity + quantity');
            const deps = extractDependencies(ast);
            expect(deps).toHaveLength(1);
            expect(deps[0]).toEqual({ field: 'quantity' });
        });

        it('should extract dependencies from nested expressions', () => {
            const ast = parseExpression('(a + b) * (c - d)');
            const deps = extractDependencies(ast);
            expect(deps).toHaveLength(4);
        });

        it('should return empty for literal-only expression', () => {
            const ast = parseExpression('42');
            const deps = extractDependencies(ast);
            expect(deps).toHaveLength(0);
        });

        it('should extract dependencies from conditional', () => {
            const ast = parseExpression('quantity > 10 ? quantity * 0.9 : quantity');
            const deps = extractDependencies(ast);
            expect(deps).toHaveLength(1);
            expect(deps[0]).toEqual({ field: 'quantity' });
        });
    });
});
