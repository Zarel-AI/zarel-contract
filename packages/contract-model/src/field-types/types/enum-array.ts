// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `enum[]` — a list of values drawn from a vocabulary declared inline with the field.
 * Self-contained capability module: value validation (array of strings, every item ∈
 * `options`), MCP Zod (`z.array(z.enum(options))`), array constraints, and a DECLARATION rule.
 *
 * WHY THIS TYPE EXISTS. Five fields in a shipped contract declared `type: string` and
 * stored a JSON array inside it. The string validator checks `typeof value === 'string'` and
 * stops, so the CONTAINER was validated and the items never were: no closed-set enforcement,
 * no item-level error, and the values compared and sorted as opaque text. One of them —
 * `clients.allowed_environments` — is the input to a fail-closed authorization decision, so
 * an authoring typo published clean and came back to a paying customer as a plan limitation.
 *
 * IT REUSES `enum`'s `options` KEY rather than inventing a parallel one. `enum[]` is to
 * `enum` what `reference[]` is to `reference`, and the declaration key follows the type.
 *
 * NO `SqlComparable`, deliberately — the `reference[]` precedent. A collection has no scalar
 * order, so it must not reach the ordering seam at all rather than reach it with a
 * `compareAs` that cannot mean anything for a jsonb blob.
 *
 * IN THE EXPRESSION ALGEBRA IT IS A `string-set` (`fieldTypeToExpressionType`): a type
 * that takes part in no operator and is read by `contains(set, value)`, which is how a check says
 * "this environment is one the plan allows". It was `unknown` until then, which let a passthrough
 * mirror publish with no grammar work and left membership unwritable in any check.
 */
import { z } from 'zod';
import { meta, makeError } from '../vocabulary.js';
import type { FieldValidationError } from '../vocabulary.js';
import type { FieldTypeModule } from '../capabilities.js';
import { checkArrayConstraints } from '../constraint-checks.js';
import { ArrayConstraintsSchema } from '../constraint-schemas.js';

const enumArray = {
    meta: meta('enum[]'),

    Validatable: {
        validate(view, value): FieldValidationError | null {
            if (!Array.isArray(value)) {
                // The old serialized shape (`'["dev","prod"]'`) lands here and is refused
                // as a TYPE violation, which is the whole point: it used to be accepted as
                // opaque text by the `string` validator.
                return makeError(view.name, 'type', 'string[]', typeof value);
            }
            const notStrings = value.filter(v => typeof v !== 'string');
            if (notStrings.length > 0) {
                return makeError(view.name, 'type', 'string[]', `array containing ${typeof notStrings[0]}`);
            }
            // NO VOCABULARY IS A REFUSAL, not a skip — a closed set checked against nothing is
            // an OPEN one wearing this type's name. The predecessor guarded the item loop with
            // `if (view.options)`, so a field whose vocabulary never reached the `options`
            // column accepted any list of strings at all: measured, `validate({name}, ['not_a_
            // field','anything'])` returned null. That state is reachable — `options_from` is
            // resolved by the importer against the entity set it is HANDED, so an import that
            // does not carry the referenced entity resolves to nothing — and it is exactly the
            // case the read path already refuses (`parsePlan`'s `requireClosedSet`: "refusing
            // to decode a closed set against nothing"). The two boundaries now agree.
            if (view.options === undefined || view.options.length === 0) {
                return {
                    field: view.name,
                    constraint: 'enum[]',
                    expected: 'a declared vocabulary',
                    actual: 'none',
                    message: `Field '${view.name}' declares no vocabulary, so no value can be `
                        + 'checked against it. A closed set with no `options` is a defect in the '
                        + 'contract, not a set that admits everything.',
                };
            }
            // The item-level check — the one the `string` validator could never perform.
            // Reported with the OFFENDING ITEMS, not just "invalid", because an operator
            // handed this error has to be able to fix the contract.
            const allowed = new Set(view.options);
            const outside = (value as string[]).filter(v => !allowed.has(v));
            if (outside.length > 0) {
                return {
                    field: view.name,
                    constraint: 'enum[]',
                    expected: view.options,
                    actual: outside,
                    message: `Field '${view.name}' contains value(s) not in the declared set: `
                        + `${outside.join(', ')}. Allowed: ${view.options.join(', ')}`,
                };
            }
            return null;
        },
    },

    ZodProducing: {
        zodSchema(view): z.ZodTypeAny {
            // `z.enum(...)` is a NATIVE constructor, so the member list survives into the
            // serialized tool schema the model receives. An earlier change lost `format: phone`'s
            // `pattern` by moving from `.regex()` to `.refine()`, which still REJECTS
            // correctly — so every parse-level test stayed green while the model lost the
            // information. A `.refine()` membership check here would repeat that exactly.
            if (view.options && view.options.length > 0) {
                return z.array(z.enum(view.options as [string, ...string[]]));
            }
            return z.array(z.string());
        },
    },

    Constrainable: { constraintSchema: (): z.ZodType<unknown, unknown, z.core.$ZodTypeInternals<unknown, unknown>> => ArrayConstraintsSchema },

    // Guarded on `Array.isArray` rather than cast — the `reference[]` precedent. A
    // `value as unknown[]` here would length-check a STRING as a collection.
    ConstraintValidatable: {
        validateConstraints: (view, value): FieldValidationError[] => (Array.isArray(value)
            ? checkArrayConstraints(view.name, value, view.constraints ?? {})
            : []),
    },

    // A COLLECTION over a closed set: one member is embodied as a one-item list, which is the
    // difference `Validatable` opens with (`!Array.isArray(value)`) and the reason this capability
    // is not the same line for both enum types.
    ClosedSet: { valueOfMember: (member: string): string[] => [member] },

    /**
     * The declaration rule: a closed set with no vocabulary is not a
     * closed set. An empty `options` admits nothing, so the field could never hold a
     * non-empty value — that is an authoring mistake, not a valid "deny everything" (the
     * deny-everything case is an empty VALUE against a non-empty vocabulary, which stays
     * legal and is what `allowed_environments: []` means to the governed route).
     */
    DeclarationValidatable: {
        validateDeclaration: (decl): string | null => {
            const derived = (decl as { options_from?: string }).options_from;
            // EXACTLY ONE source. Both is ambiguous — a reader cannot tell which wins, and
            // `resolveFieldOptions` deliberately prefers the authored one, so declaring both
            // would silently ignore the derived reference the author took the trouble to write.
            if (decl.options !== undefined && derived !== undefined) {
                return 'enum[] fields declare either `options` or `options_from`, never both';
            }
            // A DERIVED vocabulary is resolved against the whole contract, which this
            // per-field hook cannot see. Its well-formedness is checked at the contract level
            // (`validateOptionsFrom`); here the presence of the key is all there is to say.
            if (derived !== undefined) return null;
            if (!decl.options || decl.options.length === 0) {
                return 'enum[] fields must declare a non-empty `options` vocabulary, or an `options_from` reference';
            }
            if (new Set(decl.options).size !== decl.options.length) {
                return 'enum[] `options` must not contain duplicates';
            }
            return null;
        },
    },
} satisfies FieldTypeModule;

export default enumArray;
