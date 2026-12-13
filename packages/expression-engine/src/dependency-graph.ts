// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Dependency Graph for computed fields.
 *
 * Directed acyclic graph (DAG) tracking which computed fields depend on which other fields.
 * Supports topological sorting (evaluation order), cycle detection, and downstream traversal.
 */

import { CyclicDependencyError } from './errors.js';

// ============================================================================
// TYPES
// ============================================================================

export interface FieldNode {
    readonly entity: string;
    readonly field: string;
}

function nodeKey(node: FieldNode): string {
    return `${node.entity}:${node.field}`;
}

// ============================================================================
// DEPENDENCY GRAPH
// ============================================================================

export class DependencyGraph {
    /** adjacency list: from → [to, ...] (field A depends on fields B, C, ...) */
    private readonly edges = new Map<string, Set<string>>();
    /** reverse adjacency: to → [from, ...] (field B is depended upon by fields A, ...) */
    private readonly reverseEdges = new Map<string, Set<string>>();
    /** all known nodes */
    private readonly nodes = new Set<string>();

    /**
     * Add a dependency transition: `from` depends on `to`.
     * Meaning: when `to` changes, `from` must be recomputed.
     */
    addDependency(from: FieldNode, to: FieldNode): void {
        const fromKey = nodeKey(from);
        const toKey = nodeKey(to);
        this.nodes.add(fromKey);
        this.nodes.add(toKey);

        if (!this.edges.has(fromKey)) this.edges.set(fromKey, new Set());
        this.edges.get(fromKey)!.add(toKey); // eslint-disable-line @typescript-eslint/no-non-null-assertion

        if (!this.reverseEdges.has(toKey)) this.reverseEdges.set(toKey, new Set());
        this.reverseEdges.get(toKey)!.add(fromKey); // eslint-disable-line @typescript-eslint/no-non-null-assertion
    }

    /**
     * Topological sort — returns nodes in evaluation order
     * (dependencies before dependents).
     * Throws if cycles exist.
     */
    topologicalSort(): FieldNode[] {
        // Kahn's algorithm on the reverse graph.
        // Transitions: from→to means "from depends on to".
        // depCount = number of outgoing edges = number of dependencies.
        // Nodes with 0 deps (leaf values / plain fields) are processed first.
        const depCount = new Map<string, number>();
        for (const key of this.nodes) {
            depCount.set(key, 0);
        }
        for (const [fromKey, targets] of this.edges) {
            depCount.set(fromKey, targets.size);
        }

        const queue: string[] = [];
        for (const [key, count] of depCount) {
            if (count === 0) queue.push(key);
        }

        const sorted: FieldNode[] = [];
        const visited = new Set<string>();

        while (queue.length > 0) {
            const current = queue.shift()!; // eslint-disable-line @typescript-eslint/no-non-null-assertion
            if (visited.has(current)) continue;
            visited.add(current);
            sorted.push(parseKey(current));

            // Find all nodes that depend on `current`
            const dependents = this.reverseEdges.get(current);
            if (dependents) {
                for (const dep of dependents) {
                    const remaining = (depCount.get(dep) ?? 1) - 1;
                    depCount.set(dep, remaining);
                    if (remaining === 0 && !visited.has(dep)) {
                        queue.push(dep);
                    }
                }
            }
        }

        if (visited.size < this.nodes.size) {
            // Cycle detected — not all nodes were visited
            const unvisited = [...this.nodes].filter(k => !visited.has(k));
            throw new CyclicDependencyError(
                `Cyclic dependency detected involving: ${unvisited.map(k => k).join(', ')}`,
            );
        }

        return sorted;
    }

    /**
     * Detect cycles in the dependency graph.
     * Returns cycle paths if found, or null if the graph is acyclic.
     */
    detectCycles(): FieldNode[][] | null {
        const WHITE = 0, GRAY = 1, BLACK = 2;
        const color = new Map<string, number>();
        for (const key of this.nodes) color.set(key, WHITE);

        const cycles: FieldNode[][] = [];

        for (const startKey of this.nodes) {
            if (color.get(startKey) !== WHITE) continue;

            const path: string[] = [];
            const stack: Array<{ key: string; iter: Iterator<string> }> = [];

            color.set(startKey, GRAY);
            path.push(startKey);
            const startEdges = this.edges.get(startKey);
            stack.push({ key: startKey, iter: (startEdges ?? new Set<string>()).values() });

            while (stack.length > 0) {
                const top = stack[stack.length - 1];
                const next = top.iter.next();

                if (next.done) {
                    color.set(top.key, BLACK);
                    path.pop();
                    stack.pop();
                    continue;
                }

                const neighbor = next.value;
                const neighborColor = color.get(neighbor);

                if (neighborColor === GRAY) {
                    // Found a cycle: extract the cycle from path
                    const cycleStart = path.indexOf(neighbor);
                    if (cycleStart !== -1) {
                        const cycle = path.slice(cycleStart).map(parseKey);
                        cycle.push(parseKey(neighbor)); // close the cycle
                        cycles.push(cycle);
                    }
                } else if (neighborColor === WHITE) {
                    color.set(neighbor, GRAY);
                    path.push(neighbor);
                    const neighborEdges = this.edges.get(neighbor);
                    stack.push({ key: neighbor, iter: (neighborEdges ?? new Set<string>()).values() });
                }
            }
        }

        return cycles.length > 0 ? cycles : null;
    }

    /**
     * Get direct dependencies of a node (fields this node reads from).
     */
    getDependencies(node: FieldNode): FieldNode[] {
        const key = nodeKey(node);
        const deps = this.edges.get(key);
        if (!deps) return [];
        return [...deps].map(parseKey);
    }

    get size(): number {
        return this.nodes.size;
    }

    get edgeCount(): number {
        let count = 0;
        for (const targets of this.edges.values()) {
            count += targets.size;
        }
        return count;
    }
}

// ============================================================================
// HELPERS
// ============================================================================

function parseKey(key: string): FieldNode {
    const idx = key.indexOf(':');
    return { entity: key.substring(0, idx), field: key.substring(idx + 1) };
}

