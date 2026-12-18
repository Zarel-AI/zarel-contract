// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A removal from a list is asked, of every tenant (`contracts` §6).
 *
 * `max_array_delete_ratio` stood in for two questions and answered neither: the resulting state, which
 * a contract's `deny` or `min_items` answers, and whether someone meant the removal, which `confirm`
 * answers exactly. This derives the second for a tenant whose contract says nothing about it: one
 * check per `reference[]` field, evaluated and audited like any declared one. It is a DERIVED declaration
 * (`producer: 'derived'`, FR-006): the loader composes it into the contract (`derive-declarations.ts`), so it
 * is in the version a confirmation is bound to (FR-018b), and no row holds it and no export writes it.
 *
 * Its name starts with a character no declared check's can, so no declaration collides with it. No reader
 * reads that name: a reader asks the producer rule whether a check is derived, and reads the list it guards
 * off its trigger ({@link listGuardedBy}).
 */

import { PERSISTED_BASE, extractDependencies, parseExpression } from '@zarel-ai/expression-core';
import { derivedByTheLoader } from '../domain/provenance/producer-rule.js';
import { checkVerbsOf, recordWriterOf, type Check, type CheckTrigger, type DeclaresRecords, type ExpressionCheck } from '../domain/types/schema.js';
import { asksAHuman } from './approval-schemas.js';

const NAME_PREFIX = '_removal_from_';

/**
 * The list a derived consent to a removal guards, read off its one trigger (an update of that list), or `undefined`
 * for a check the loader did not derive. The removal consent is the one check the loader derives.
 */
export function listGuardedBy(check: Pick<Check, 'on' | 'producer'>): string | undefined {
    if (!derivedByTheLoader(check)) return undefined;
    const [trigger] = check.on;
    return typeof trigger === 'object' && 'update' in trigger ? trigger.update[0] : undefined;
}

interface DeclaredCheck {
    readonly on: ReadonlyArray<CheckTrigger>;
    readonly producer?: Check['producer'];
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
 * question and replaces nothing. An entity its grants do not write takes none: its one writer (a restore, the
 * sync door, its capability) asks nobody.
 */
export function listsLeftToTheDefault(
    entity: { readonly checks?: ReadonlyArray<DeclaredCheck> | undefined } & DeclaresRecords,
    listFields: readonly string[],
): readonly string[] {
    if (recordWriterOf(entity) !== 'grants') return [];
    // A consent the loader already derived is no contract's own: over a composed contract, it replaces nothing.
    const ownConfirms = (entity.checks ?? []).filter((check) => asksAHuman(check) && listGuardedBy(check) === undefined && checkVerbsOf(check.on).includes('update'));
    return listFields.filter((field) => !ownConfirms.some((check) => check.expression !== undefined && readsField(check.expression, field)));
}

/**
 * The derived check of each of `listFields` {@link listsLeftToTheDefault} leaves to it. It asks every writer who can remove from the
 * list, which is what `approved_by: actor` says: no role list stands beside the grants to drift from them. It fires on an
 * update of that list alone, and `removes` holds only where the update took an element out.
 */
export function removalConsentChecksOf(
    entity: { readonly checks?: ReadonlyArray<DeclaredCheck> | undefined } & DeclaresRecords,
    listFields: readonly string[],
): ExpressionCheck[] {
    return listsLeftToTheDefault(entity, listFields)
        .map((field) => ({
            name: `${NAME_PREFIX}${field}`,
            on: [{ update: [field] }],
            expression: `removes(${PERSISTED_BASE}.${field}, ${field})`,
            approved_by: 'actor',
            message: `removal_from_${field}`,
            producer: 'derived',
        }));
}
