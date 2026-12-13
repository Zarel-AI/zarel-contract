// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * What a field's sources resolve to, for `modelVisibilityOf` (`regulatory` §1, `contracts` §9i).
 *
 * What the model may see follows where a value comes from: a field computed from a hidden one, or
 * bound from one, holds what that one holds. Each source answers as a field of its own, so a source
 * declaring `model: visible` is what its author opened, and a computation stops there. The walk is
 * `fieldReadJudge`'s, every read of it instead of the first, because a stricter source can follow a
 * laxer one or a hop it cannot follow. A value through a hidden relation comes from that relation, so
 * an aggregation reads the field it goes through; a count with no filter reads no value, and inherits nothing.
 */

import { parseExpression, type ExpressionAST } from '@zarel-ai/expression-core';
import { PERSON_NAME_FIELD, USERS_ENTITY } from '@zarel-ai/core';
import { modelVisibilityOf, stricterVisibility, type ModelVisibility } from '@zarel-ai/contract-model/domain/model-visibility.js';
import type { ValidatableEntity, ValidatableField } from './expression-validator.js';
import { visitFieldReads } from './personal-read.js';

/** The visibility of a field of the catalog, by its entity's name and its own. */
export type ModelVisibilityIn = (entity: string, field: string) => ModelVisibility;

/** What a read nothing can resolve is taken for: nothing shows it reads nothing hidden. */
const UNRESOLVED: ModelVisibility = 'reference';

/**
 * The visibility of every field of a catalog. Each field is walked once, when first asked, so holding
 * one of these costs nothing until a reader asks. A catalog is whole and published: build another for
 * another catalog.
 */
export function modelVisibilityIn(entities: ReadonlyArray<ValidatableEntity>): ModelVisibilityIn {
    const byName = new Map(entities.map((entity) => [entity.name, entity]));
    const resolved = new Map<string, ModelVisibility>();
    const walking = new Set<string>();

    const visibilityOf: ModelVisibilityIn = (entityName, fieldName) => {
        const key = `${entityName}.${fieldName}`;
        const known = resolved.get(key);
        if (known !== undefined) return known;
        const entity = byName.get(entityName);
        const field = entity?.fields.find((candidate) => candidate.name === fieldName);
        // Publish refuses a cycle, so one met here is a read this walk cannot resolve.
        if (entity === undefined || field === undefined || walking.has(key)) return UNRESOLVED;
        walking.add(key);
        const visibility = modelVisibilityOf(
            { entity: entityName, name: fieldName, model: field.model, personal: field.personal },
            () => sourcesResolveTo(entity, field),
        );
        walking.delete(key);
        resolved.set(key, visibility);
        return visibility;
    };

    const sourcesResolveTo = (entity: ValidatableEntity, field: ValidatableField): ModelVisibility => {
        let strictest: ModelVisibility = 'visible';
        const take = (visibility: ModelVisibility): void => { strictest = stricterVisibility(strictest, visibility); };
        for (const source of [field.compute?.expression, field.bind]) {
            if (source === undefined) continue;
            let ast: ExpressionAST;
            try {
                ast = parseExpression(source);
            } catch {
                // A published computation parses; one that does not cannot be shown to read nothing.
                take(UNRESOLVED);
                continue;
            }
            visitFieldReads(ast, entity, entities, (read, declaring) => { take(visibilityOf(declaring.name, read.name)); }, {
                stopAtComputed: true,
                readsCollections: true,
                unresolved: () => { take(UNRESOLVED); },
                actorName: () => { take(visibilityOf(USERS_ENTITY, PERSON_NAME_FIELD)); },
            });
        }
        return strictest;
    };

    return visibilityOf;
}
