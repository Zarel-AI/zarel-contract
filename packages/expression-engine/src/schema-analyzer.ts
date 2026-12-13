// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Schema Analyzer.
 *
 * Builds a DependencyGraph from entity schemas by parsing all computed field expressions
 * and extracting their dependencies.
 */

import { parseExpression, extractDependencies, type FieldDependency } from '@zarel-ai/expression-core';
import { DependencyGraph } from './dependency-graph.js';
import type { FieldNode } from './dependency-graph.js';
import type { ValidatableEntity } from './expression-validator.js';

/**
 * Build a DependencyGraph from all computed fields across all entities.
 *
 * For each computed field, parses the expression, extracts dependencies,
 * and adds graph edges to the graph: computedField → dependency.
 */
export function buildDependencyGraph(entities: ReadonlyArray<ValidatableEntity>): DependencyGraph {
    const graph = new DependencyGraph();

    for (const entity of entities) {
        for (const field of entity.fields) {
            if (!field.compute) continue;

            const from: FieldNode = { entity: entity.name, field: field.name };
            // What a dependency reads is a field of the ENTITY it reaches, and an expression names that
            // through its own reference field: `customer.rating` reads `customers.rating`. A node keyed by
            // the reference's name is on no cycle, so a publish let through what never finishes.
            const reachedEntity = (dep: FieldDependency, name: string): string => (dep.backRef === undefined
                ? entity.fields.find(f => f.name === name && (f.type === 'reference' || f.type === 'reference[]'))?.references
                : undefined) ?? name;

            try {
                const ast = parseExpression(field.compute.expression);
                const deps = extractDependencies(ast);

                for (const dep of deps) {
                    if (dep.field === '*') {
                        // Aggregation dependency — depends on the collection entity as a whole
                        // We represent this as a dependency on a virtual "*" field
                        graph.addDependency(from, { entity: reachedEntity(dep, dep.entity!), field: '*' }); // eslint-disable-line @typescript-eslint/no-non-null-assertion
                    } else if (dep.entity) {
                        // Cross-entity dependency (navigation or scoped aggregation field)
                        graph.addDependency(from, { entity: reachedEntity(dep, dep.entity), field: dep.field });
                    } else {
                        // Local field dependency
                        graph.addDependency(from, { entity: entity.name, field: dep.field });
                    }
                }
            } catch {
                // Parse errors are handled by the validator; skip for graph building
            }
        }
    }

    return graph;
}
