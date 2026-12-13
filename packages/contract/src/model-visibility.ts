// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { declaredVisibility } from '@zarel-ai/contract-model/domain/model-visibility.js';
import type { ModelVisibility } from '@zarel-ai/contract-model/domain/model-visibility.js';
import { modelVisibilityIn, toValidatableEntity } from '@zarel-ai/expression-engine';
import type { SystemContract } from '@zarel-ai/contract-model/authoring/schemas';

export type { ModelVisibility };

/** What a field of a contract's catalog shows the model, by its entity's name and its own. */
export type FieldModelVisibility = (entity: string, field: string) => ModelVisibility;

/**
 * What the model may see of each field of a contract's entities: a field's own `model` declaration, or what the fields it is
 * computed from, bound from or references hold, whichever is stricter. A field the catalog does not hold answers `reference`.
 */
export function fieldModelVisibility(entities: SystemContract['entities']): FieldModelVisibility {
    return modelVisibilityIn(entities.map((entity) => toValidatableEntity({
        name: entity.name,
        fields: entity.fields.map((field) => ({
            name: field.name,
            field_type: field.type,
            references: field.references,
            compute: field.compute,
            binding: field.binding,
            is_personal: field.personal,
            model_visibility: declaredVisibility(field.model),
        })),
    })));
}
