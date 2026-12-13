// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { extractDependencies, parseExpression } from '@zarel-ai/expression-core';

/** What the walk needs of an entity: its fields, and for a computed one its expression and strategy. */
export interface ReadFieldsEntity {
    readonly fields: ReadonlyArray<{
        readonly name: string;
        readonly compute?: { readonly expression: string; readonly strategy: string } | undefined;
    }>;
}

/**
 * The read-strategy computed fields of `entity` that `expression` reads, directly or through another computed field of the
 * same record, sorted. A `write` field is stored with the record, so the record's own copy already holds it; a
 * read field has no copy, so a digest of the record covers it only by naming it. Only a bare name of the record's own is
 * a field here: a path through a reference, and what a collection's rows hold, are other records' values. An expression that
 * does not parse reads nothing: the syntax pass refuses it.
 */
export function readFieldsReadBy(expression: string, entity: ReadFieldsEntity): string[] {
    const computed = new Map(entity.fields.flatMap((field) => field.compute === undefined ? [] : [[field.name, field.compute] as const]));
    const found = new Set<string>();
    const walk = (source: string): void => {
        let deps;
        try {
            deps = extractDependencies(parseExpression(source));
        } catch {
            return;
        }
        for (const dep of deps) {
            if (dep.entity !== undefined) continue;
            const compute = computed.get(dep.field);
            if (compute?.strategy !== 'read' || found.has(dep.field)) continue;
            found.add(dep.field);
            walk(compute.expression);
        }
    };
    walk(expression);
    return [...found].sort();
}
