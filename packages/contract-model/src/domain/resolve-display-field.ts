// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// Pure resolution of an entity's display (label) field and of the
// effective display field for a reference. No I/O; consumed by the catalog
// projection and by the runtime record-read reference resolver.

import type { FieldRecord } from './types/schema.js';

/**
 * The minimal entity shape the display-field resolvers need. Both
 * `EntityWithDetails` (runtime read path, loaded with entity-level `display_field`)
 * and the in-memory `ContractEntity` (catalog projection) satisfy this, so the
 * single-source resolver serves both without a cast.
 */
export interface DisplayFieldEntity {
    readonly display_field?: string;
    readonly fields: ReadonlyArray<{ readonly name: string; readonly constraints?: Record<string, unknown>; readonly personal?: boolean; readonly is_personal?: boolean }>;
}

/**
 * The field that labels a record of `entity`:
 *   declared `display_field` → first field whose `constraints.unique` is true → null.
 * `null` means "no natural label" — the caller renders the record id.
 */
export function resolveEntityDisplayField(entity: DisplayFieldEntity): string | null {
    if (entity.display_field) return entity.display_field;
    const firstUnique = entity.fields.find(
        (f): boolean => (f.constraints as { unique?: unknown } | undefined)?.unique === true,
    );
    return firstUnique ? firstUnique.name : null;
}

/**
 * The field of the *referenced* entity to display for `field`:
 *   per-reference `display_field` override → target entity's display field → null.
 * Only meaningful for `reference` / `reference[]` fields.
 */
export function resolveReferenceDisplayField(
    field: Pick<FieldRecord, 'display_field'>,
    targetEntity: DisplayFieldEntity,
): string | null {
    if (field.display_field) return field.display_field;
    return resolveEntityDisplayField(targetEntity);
}

/**
 * The field a person's words can find a record of `targetEntity` by, for `field`: its display field,
 * unless that is personal: publish refuses a personal display field (`contract-validator-personal`), so this
 * guards a contract no publish judged. A person's name is no such field: it is declared without `personal`.
 */
export function resolveReferenceLookupField(
    field: Pick<FieldRecord, 'display_field'>,
    targetEntity: DisplayFieldEntity,
): string | null {
    const label = resolveReferenceDisplayField(field, targetEntity);
    return targetEntity.fields.some((f) => f.name === label && (f.personal === true || f.is_personal === true)) ? null : label;
}
