// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A flow schema with every field in hand.
 *
 * An authored schema names some fields instead of declaring them, taking the declaration from the entity it
 * derives from (`from:`). The runtime validates and prompts over declarations, never over names, so the
 * derivation is resolved ONCE, where the tenant's contract is projected, by this function: the engine that
 * validates a value then holds no entity catalog and cannot read a stale one.
 */

import { ValidationError } from '@zarel-ai/core';
import type { FieldRecord } from './types/schema.js';
import type { ResolvedFlowSchema, SchemaDeclaration, ValueDeclaration } from './types/flow.js';

/** An entity field as the declaration the entity itself made of it, `required` included (spec Q2). */
export function declarationOfField(field: FieldRecord): ValueDeclaration {
    return {
        name: field.name,
        type: field.field_type,
        required: field.is_required,
        ...(field.options !== undefined ? { options: field.options } : {}),
        ...(field.references !== undefined ? { references: field.references } : {}),
        ...(field.display_field !== undefined ? { display_field: field.display_field } : {}),
        ...(field.constraints !== undefined ? { constraints: field.constraints } : {}),
        ...(field.config !== undefined ? { config: field.config } : {}),
    };
}

/**
 * `entityFieldsOf` answers the declarations of an entity's fields (`declarationOfField` maps a loaded
 * `FieldRecord`, and an authored field already is one), or `undefined` for an entity the contract lacks: the
 * resolver is the caller's catalog's reader and owns no catalog shape of its own.
 */
export function resolveFlowSchemas(
    schemas: ReadonlyArray<SchemaDeclaration>,
    entityFieldsOf: (entity: string) => ReadonlyArray<ValueDeclaration> | undefined,
): Record<string, ResolvedFlowSchema> {
    const out: Record<string, ResolvedFlowSchema> = {};
    for (const schema of schemas) {
        const { name } = schema;
        const source = schema.from === undefined ? undefined : entityFieldsOf(schema.from);
        if (schema.from !== undefined && source === undefined) {
            throw new ValidationError([`schema '${name}' derives from entity '${schema.from}', which the contract does not declare`]);
        }
        const taken = schema.take.map((entry): ValueDeclaration => {
            const field = source?.find((f) => f.name === entry);
            if (field === undefined) {
                throw new ValidationError([`schema '${name}' names field '${entry}', which entity '${schema.from ?? '(none)'}' does not declare`]);
            }
            return field;
        });
        const fields = [...taken, ...schema.fields];
        out[name] = { ...(schema.description !== undefined ? { description: schema.description } : {}), fields };
    }
    return out;
}
