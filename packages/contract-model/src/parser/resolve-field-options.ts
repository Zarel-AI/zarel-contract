// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Resolve a field's effective option vocabulary.
 *
 * A closed-set field declares its members one of two ways, and exactly one:
 *
 *   options:      [dev, prod]     — AUTHORED, the vocabulary is values
 *   options_from: plans.fields             — DERIVED, the vocabulary is names of contract elements
 *
 * `plan_feature_groups.field_keys` is the second kind: its items name fields of `plans`, so
 * there is nothing for an author to write. Spelling them inline would be a second copy of an
 * entity's own field list — the duplicated-list disease one level up, and it would go stale in
 * silence the first time a field was renamed.
 *
 * ## Why this is not an entity `check`
 *
 * The incumbent primitive was an entity-level `check`, which already runs at the
 * write boundary and is contract-declared. Measured, it CANNOT express this, for two
 * independent reasons: the expression AST has no array literal and no membership operator, so
 * "every item of this list …" is inexpressible; and an expression's scope resolves declared
 * fields of a RECORD plus named navigation bases, with no route to a contract's field CATALOG.
 *
 * ## Why resolution happens here and not at the write boundary
 *
 * `options` is a PERSISTED column (`entities/fields.options TEXT[]`). Resolving at publish and
 * storing the result means the write boundary reads `options` exactly as it always has — one
 * predicate, no catalog lookup on a hot path, and `enum[]`'s `Validatable` needs no knowledge
 * that a vocabulary can be derived at all.
 *
 * The cost, stated: a persisted vocabulary is a snapshot. It cannot go stale in practice
 * because adding a field to `plans` IS a contract edit, and a contract republishes as a unit —
 * the same publish that adds the field re-resolves every `options_from` that points at it.
 */

/** The minimum shape this resolver needs — deliberately structural, so callers at any layer fit. */
export interface OptionSourceEntity {
    readonly name: string;
    readonly fields: ReadonlyArray<{ readonly name: string }>;
}

export interface OptionSourceField {
    readonly name: string;
    readonly options?: readonly string[] | undefined;
    readonly options_from?: string | undefined;
}

/** The only supported derivation today: the declared field NAMES of another entity. */
const FIELDS_SUFFIX = '.fields';

/**
 * Parse an `options_from` reference into the entity it names.
 * Returns `null` when the shape is not `<entity>.fields` — the caller decides whether that is
 * a publish error (it is) or a silent skip (it is not).
 */
export function parseOptionsFrom(reference: string): { entity: string } | null {
    if (!reference.endsWith(FIELDS_SUFFIX)) return null;
    const entity = reference.slice(0, -FIELDS_SUFFIX.length);
    return entity.length > 0 && !entity.includes('.') ? { entity } : null;
}

/**
 * The effective vocabulary for a field, or `undefined` when it declares none.
 *
 * AUTHORED WINS AND IS NEVER OVERWRITTEN. A caller that unconditionally replaced `options`
 * with a derived list would destroy every `enum` field in the contract while passing every
 * test written about `options_from` — which is why the pin test carries that complement.
 */
export function resolveFieldOptions(
    field: OptionSourceField,
    entities: ReadonlyArray<OptionSourceEntity>,
): readonly string[] | undefined {
    if (field.options !== undefined) return field.options;
    if (field.options_from === undefined) return undefined;

    const parsed = parseOptionsFrom(field.options_from);
    if (parsed === null) return undefined;

    const source = entities.find((e) => e.name === parsed.entity);
    if (source === undefined) return undefined;
    return source.fields.map((f) => f.name);
}

/**
 * Publish-time validation for one `options_from` reference, as an error string or `null`.
 *
 * Separate from `resolveFieldOptions` on purpose: the resolver answers "what is the
 * vocabulary", this answers "is the declaration well-formed". Collapsing them would make an
 * unresolvable reference indistinguishable from a field that simply declares no options — the
 * absence-versus-refusal confusion that `ConstraintValidatable`'s opt-in shape exists to avoid.
 */
export function validateOptionsFrom(
    field: OptionSourceField,
    entities: ReadonlyArray<OptionSourceEntity>,
): string | null {
    if (field.options_from === undefined) return null;

    const parsed = parseOptionsFrom(field.options_from);
    if (parsed === null) {
        return `Field '${field.name}': \`options_from\` must be of the form '<entity>.fields', got '${field.options_from}'`;
    }
    const source = entities.find((e) => e.name === parsed.entity);
    if (source === undefined) {
        return `Field '${field.name}': \`options_from\` names entity '${parsed.entity}', which this contract does not declare`;
    }
    if (source.fields.length === 0) {
        return `Field '${field.name}': \`options_from\` resolves to entity '${parsed.entity}', which declares no fields — the vocabulary would be empty`;
    }
    return null;
}
