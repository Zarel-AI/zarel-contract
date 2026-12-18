// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno

import type { ModelVisibility } from '@zarel-ai/contract-model/domain/model-visibility.js';
import type { ValidatableEntity } from './expression-validator.js';

/** What this package reads of an entity's declaration: the shape a contract's and a loaded entity's share. */
export interface EntityDeclaration {
    readonly name: string;
    readonly fields: ReadonlyArray<{
        readonly name: string;
        readonly field_type: string;
        readonly references?: string | undefined;
        readonly compute?: { readonly expression: string; readonly strategy: 'write' | 'read'; readonly cache?: boolean } | null | undefined;
        readonly binding?: object | null | undefined;
        readonly is_personal?: boolean | undefined;
        readonly model_visibility?: ModelVisibility | null | undefined;
    }>;
    readonly records?: { readonly single?: boolean | undefined } | null | undefined;
}

/**
 * An entity as the expression engine reads it: the single mapper, so the computed-field cache, the
 * checks' field-type resolver, the door and the catalog all see identical field metadata (ADR-0122 NG-006).
 */
export function toValidatableEntity(e: EntityDeclaration): ValidatableEntity {
    return {
        name: e.name,
        fields: e.fields.map((f) => ({
            name: f.name,
            type: f.field_type,
            references: f.references,
            compute: f.compute ? { expression: f.compute.expression, strategy: f.compute.strategy, cache: f.compute.cache } : undefined,
            personal: f.is_personal === true,
            ...(f.model_visibility != null ? { model: f.model_visibility } : {}),
            ...(f.binding != null && 'bind' in f.binding ? { bind: f.binding.bind as string } : {}),
        })),
        ...(e.records?.single === true ? { records: { single: true } } : {}),
    };
}
