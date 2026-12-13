// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Dependency graph tests (ADR-0056, Phase 2).
 * Validates DAG building, topological sort, cycle detection, and downstream traversal.
 */
import { DependencyGraph } from '../src/dependency-graph';
import { CyclicDependencyError } from '../src/errors';
import { buildDependencyGraph } from '../src/schema-analyzer';
import type { FieldNode } from '../src/dependency-graph';
import type { ValidatableEntity } from '../src/expression-validator';

function fn(entity: string, field: string): FieldNode {
    return { entity, field };
}

describe('DependencyGraph', () => {
    // ================================================================
    // Basic operations
    // ================================================================
    describe('basic operations', () => {
        it('should track nodes and edges', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('orders', 'total'), fn('orders', 'quantity'));
            g.addDependency(fn('orders', 'total'), fn('orders', 'unit_price'));

            expect(g.size).toBe(3);
            expect(g.edgeCount).toBe(2);
        });

        it('should return direct dependencies', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('orders', 'total'), fn('orders', 'quantity'));
            g.addDependency(fn('orders', 'total'), fn('orders', 'unit_price'));

            const deps = g.getDependencies(fn('orders', 'total'));
            expect(deps).toHaveLength(2);
            expect(deps).toEqual(expect.arrayContaining([
                fn('orders', 'quantity'),
                fn('orders', 'unit_price'),
            ]));
        });
    });

    // ================================================================
    // Topological sort
    // ================================================================
    describe('topologicalSort', () => {
        it('should sort linear chain: a → b → c', () => {
            const g = new DependencyGraph();
            // c depends on b, b depends on a
            g.addDependency(fn('e', 'c'), fn('e', 'b'));
            g.addDependency(fn('e', 'b'), fn('e', 'a'));

            const sorted = g.topologicalSort();
            const names = sorted.map(n => n.field);

            expect(names.indexOf('a')).toBeLessThan(names.indexOf('b'));
            expect(names.indexOf('b')).toBeLessThan(names.indexOf('c'));
        });

        it('should sort diamond: d depends on b and c, both depend on a', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('e', 'd'), fn('e', 'b'));
            g.addDependency(fn('e', 'd'), fn('e', 'c'));
            g.addDependency(fn('e', 'b'), fn('e', 'a'));
            g.addDependency(fn('e', 'c'), fn('e', 'a'));

            const sorted = g.topologicalSort();
            const names = sorted.map(n => n.field);

            expect(names.indexOf('a')).toBeLessThan(names.indexOf('b'));
            expect(names.indexOf('a')).toBeLessThan(names.indexOf('c'));
            expect(names.indexOf('b')).toBeLessThan(names.indexOf('d'));
            expect(names.indexOf('c')).toBeLessThan(names.indexOf('d'));
        });

        it('should handle independent nodes', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('e', 'a'), fn('e', 'x'));
            g.addDependency(fn('e', 'b'), fn('e', 'y'));

            const sorted = g.topologicalSort();
            expect(sorted).toHaveLength(4);
        });

        it('should throw CyclicDependencyError for cycles', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('e', 'a'), fn('e', 'b'));
            g.addDependency(fn('e', 'b'), fn('e', 'a'));

            expect(() => g.topologicalSort()).toThrow(CyclicDependencyError);
        });
    });

    // ================================================================
    // Cycle detection
    // ================================================================
    describe('detectCycles', () => {
        it('should return null for acyclic graph', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('e', 'total'), fn('e', 'quantity'));
            g.addDependency(fn('e', 'total'), fn('e', 'unit_price'));

            expect(g.detectCycles()).toBeNull();
        });

        it('should detect simple 2-node cycle', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('e', 'a'), fn('e', 'b'));
            g.addDependency(fn('e', 'b'), fn('e', 'a'));

            const cycles = g.detectCycles();
            expect(cycles).not.toBeNull();
            expect(cycles!.length).toBeGreaterThan(0);
        });

        it('should detect 3-node cycle', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('e', 'a'), fn('e', 'b'));
            g.addDependency(fn('e', 'b'), fn('e', 'c'));
            g.addDependency(fn('e', 'c'), fn('e', 'a'));

            const cycles = g.detectCycles();
            expect(cycles).not.toBeNull();
        });

        it('should detect self-cycle', () => {
            const g = new DependencyGraph();
            g.addDependency(fn('e', 'a'), fn('e', 'a'));

            const cycles = g.detectCycles();
            expect(cycles).not.toBeNull();
        });
    });
});


// ================================================================
// Schema Analyzer — buildDependencyGraph
// ================================================================
describe('Schema Analyzer', () => {
    it('should build graph from entities with computed fields', () => {
        const entities: ValidatableEntity[] = [
            {
                name: 'orders',
                fields: [
                    { name: 'quantity', type: 'number' },
                    { name: 'unit_price', type: 'number' },
                    { name: 'total', type: 'number', compute: { expression: 'quantity * unit_price', strategy: 'write' } },
                ],
            },
        ];

        const graph = buildDependencyGraph(entities);
        expect(graph.size).toBeGreaterThan(0);

        const sorted = graph.topologicalSort();
        const names = sorted.map(n => n.field);
        expect(names.indexOf('quantity')).toBeLessThan(names.indexOf('total'));
        expect(names.indexOf('unit_price')).toBeLessThan(names.indexOf('total'));
    });

    it('should handle chained computed fields', () => {
        const entities: ValidatableEntity[] = [
            {
                name: 'orders',
                fields: [
                    { name: 'quantity', type: 'number' },
                    { name: 'unit_price', type: 'number' },
                    { name: 'subtotal', type: 'number', compute: { expression: 'quantity * unit_price', strategy: 'write' } },
                    { name: 'tax', type: 'number', compute: { expression: 'subtotal * 0.1', strategy: 'write' } },
                    { name: 'total', type: 'number', compute: { expression: 'subtotal + tax', strategy: 'write' } },
                ],
            },
        ];

        const graph = buildDependencyGraph(entities);
        const sorted = graph.topologicalSort();
        const names = sorted.map(n => n.field);

        expect(names.indexOf('quantity')).toBeLessThan(names.indexOf('subtotal'));
        expect(names.indexOf('subtotal')).toBeLessThan(names.indexOf('tax'));
        expect(names.indexOf('subtotal')).toBeLessThan(names.indexOf('total'));
        expect(names.indexOf('tax')).toBeLessThan(names.indexOf('total'));
    });

    it('should detect cycles across computed fields', () => {
        const entities: ValidatableEntity[] = [
            {
                name: 'orders',
                fields: [
                    { name: 'a', type: 'number', compute: { expression: 'b + 1', strategy: 'write' } },
                    { name: 'b', type: 'number', compute: { expression: 'a + 1', strategy: 'write' } },
                ],
            },
        ];

        const graph = buildDependencyGraph(entities);
        const cycles = graph.detectCycles();
        expect(cycles).not.toBeNull();
    });

    it('should handle entities with no computed fields', () => {
        const entities: ValidatableEntity[] = [
            {
                name: 'items',
                fields: [
                    { name: 'name', type: 'string' },
                    { name: 'price', type: 'number' },
                ],
            },
        ];

        const graph = buildDependencyGraph(entities);
        expect(graph.size).toBe(0);
    });

    it('should handle cross-entity navigation dependencies', () => {
        const entities: ValidatableEntity[] = [
            {
                name: 'orders',
                fields: [
                    { name: 'quantity', type: 'number' },
                    { name: 'menu_item', type: 'reference', references: 'menu_items' },
                    { name: 'line_total', type: 'number', compute: { expression: 'menu_item.price * quantity', strategy: 'write' } },
                ],
            },
            {
                name: 'menu_items',
                fields: [
                    { name: 'name', type: 'string' },
                    { name: 'price', type: 'number' },
                ],
            },
        ];

        const graph = buildDependencyGraph(entities);
        const sorted = graph.topologicalSort();
        const keys = sorted.map(n => `${n.entity}:${n.field}`);

        expect(keys.indexOf('menu_items:price')).toBeLessThan(keys.indexOf('orders:line_total'));
        expect(keys.indexOf('orders:quantity')).toBeLessThan(keys.indexOf('orders:line_total'));
    });

    it('should handle aggregation dependencies', () => {
        const entities: ValidatableEntity[] = [
            {
                name: 'orders',
                fields: [
                    { name: 'line_items', type: 'reference[]', references: 'line_items' },
                    { name: 'order_total', type: 'number', compute: { expression: 'line_items.sum(amount)', strategy: 'write' } },
                ],
            },
            {
                name: 'line_items',
                fields: [
                    { name: 'amount', type: 'number' },
                ],
            },
        ];

        const graph = buildDependencyGraph(entities);
        expect(graph.size).toBeGreaterThan(0);
        expect(graph.detectCycles()).toBeNull();
    });

    it('should skip fields with unparseable expressions', () => {
        const entities: ValidatableEntity[] = [
            {
                name: 'orders',
                fields: [
                    { name: 'quantity', type: 'number' },
                    { name: 'bad', type: 'number', compute: { expression: '+ +', strategy: 'write' } },
                    { name: 'good', type: 'number', compute: { expression: 'quantity * 2', strategy: 'write' } },
                ],
            },
        ];

        const graph = buildDependencyGraph(entities);
        // bad field should be skipped, good field should be in graph
        const sorted = graph.topologicalSort();
        expect(sorted.some(n => n.field === 'good')).toBe(true);
    });
});
