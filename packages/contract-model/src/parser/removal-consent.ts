// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A removal from a list is asked, of every tenant (`contracts` §6).
 *
 * `max_array_delete_ratio` stood in for two questions and answered neither: the resulting state, which
 * a contract's `deny` or `min_items` answers, and whether someone meant the removal, which `confirm`
 * answers exactly. This derives the second for a tenant whose contract says nothing about it: one
 * check per `reference[]` field, evaluated and audited like any declared one. It lives in the write
 * path's view of the contract (`buildEnforcedEntitySchemaProjection`), because a capability contributes whole
 * entities and has no slot for a check on a tenant's, and it stays out of what is stored, digested and
 * shown, so a published contract says only what its author wrote.
 *
 * Its name starts with a character no declared check's can, so no declaration collides with it.
 */

import { PERSISTED_BASE, extractDependencies, parseExpression } from '@zarel-ai/expression-core';
import { checkVerbsOf, type CheckTrigger, type ExpressionCheck } from '../domain/types/schema.js';
import { asksAHuman } from './approval-schemas.js';

const NAME_PREFIX = '_removal_from_';

/** The field a removal-consent check guards, or `undefined` for any other check. */
export function fieldOfRemovalConsent(checkName: string): string | undefined {
    return checkName.startsWith(NAME_PREFIX) ? checkName.slice(NAME_PREFIX.length) : undefined;
}

interface DeclaredCheck {
    readonly on: ReadonlyArray<CheckTrigger>;
    readonly approved_by?: 'nobody' | 'actor' | 'others' | undefined;
    readonly expression?: string;
}

/** Whether `expression` reads `field` of this record: as it stands, as it stood, or aggregated over. */
function readsField(expression: string, field: string): boolean {
    try {
        return extractDependencies(parseExpression(expression)).some((dep) => (
            dep.entity === undefined || dep.entity === PERSISTED_BASE ? dep.field === field : dep.entity === field && dep.backRef === undefined
        ));
    } catch {
        // Publish refuses an expression that does not parse, and an evaluation of one fails closed.
        return false;
    }
}

/**
 * Which of `listFields`, the entity's writable `reference[]` fields, are left to the default. A
 * contract's own `confirmation` or `approval` on `update` reading the field replaces it; a deny answers the other
 * question and replaces nothing. A synced entity takes none: only its door writes it, and that door
 * asks nobody.
 */
export function listsLeftToTheDefault(
    entity: { readonly checks?: ReadonlyArray<DeclaredCheck> | undefined; readonly sync?: unknown },
    listFields: readonly string[],
): readonly string[] {
    if (entity.sync !== undefined) return [];
    const ownConfirms = (entity.checks ?? []).filter((check) => asksAHuman(check) && checkVerbsOf(check.on).includes('update'));
    return listFields.filter((field) => !ownConfirms.some((check) => check.expression !== undefined && readsField(check.expression, field)));
}

/**
 * The default check of each of `listFields` {@link listsLeftToTheDefault} leaves to it. It asks every writer who can remove from the
 * list, which is what `approved_by: actor` says: no role list stands beside the grants to drift from them.
 */
export function removalConsentChecksOf(
    entity: { readonly checks?: ReadonlyArray<DeclaredCheck> | undefined; readonly sync?: unknown },
    listFields: readonly string[],
): ExpressionCheck[] {
    return listsLeftToTheDefault(entity, listFields)
        .map((field) => ({
            name: `${NAME_PREFIX}${field}`,
            on: ['update'],
            expression: `removes(${PERSISTED_BASE}.${field}, ${field})`,
            approved_by: 'actor',
            message: `removal_from_${field}`,
        }));
}
