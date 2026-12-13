// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `enum[]` — the closed value list (spec `20260818-132747-closed-set-field-type`, US1).
 *
 * WHAT THIS PINS, and why each clause exists rather than being obvious:
 *
 * The defect this type closes is not "there was no array type". It is that five contract
 * fields declared `type: string` and stored a JSON array inside it, so the only validator
 * that ran was `typeof value === 'string'` — the CONTAINER was checked and the items were
 * not. One of those fields gates a 403: `create_environment` reads
 * `agents.allowed_environments` and returns a PLAN-LIMIT body for a value not in the list,
 * so an authoring typo published clean and reached a paying customer as a plan limitation.
 *
 * So the load-bearing assertions here are the ITEM-level ones. A test that only proved
 * "an array is accepted, a string is not" would pass against the very defect being closed.
 */
import { toJSONSchema } from 'zod';
import type { FieldView } from '../capabilities.js';
import enumArray from './enum-array.js';

const view = (options: readonly string[], constraints?: Record<string, unknown>): FieldView => ({
    name: 'allowed_environments',
    options,
    constraints,
});

const ENVIRONMENTS = ['dev', 'prod', 'custom'] as const;

describe('enum[] — value validation', () => {

    it('accepts the EMPTY list', () => {
        // `enabled_plugins` was `[]` at every seeded site and `allowed_environments: []` is
        // what the governed route treats as fail-closed. Empty must stay expressible, and
        // distinct from absent — a type that rejected it would break the deny-all case.
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), [])).toBeNull();
    });

    it('REFUSES an item outside the vocabulary, naming the item', () => {
        // The whole point. `stagng` is the worked typo from the spec.
        const error = enumArray.Validatable.validate(view(ENVIRONMENTS), ['prod', 'stagng']);
        expect(error).not.toBeNull();
        expect(error?.field).toBe('allowed_environments');
        // An operator must be able to act on this: the offending ITEM has to appear, not
        // just "the value is invalid".
        expect(JSON.stringify(error)).toContain('stagng');
    });

    it('refuses a value that is not a list at all — including the old serialized shape', () => {
        // `"[\"dev\",\"prod\"]"` is exactly what the seed used to hold. It must now be a
        // TYPE violation, not silently accepted as opaque text.
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), '["dev","prod"]')).not.toBeNull();
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), 'dev')).not.toBeNull();
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), 42)).not.toBeNull();
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), { dev: true })).not.toBeNull();
    });

    it('refuses a list whose items are not strings', () => {
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), ['dev', 7])).not.toBeNull();
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), [null])).not.toBeNull();
    });
});

describe('enum[] — the two boundary cases the spec declares', () => {
    it('ORDER is significant: two lists with the same items in a different order are different values', () => {
        // Both are valid, and nothing canonicalizes them. Imposing set semantics would need a
        // sorting write path and would make the spec-047 byte round-trip depend on that sort.
        // `unique_items: true` is how a site says "this is a set"; the type does not decide it.
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), ['dev', 'prod'])).toBeNull();
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), ['prod', 'dev'])).toBeNull();
    });

    it('DUPLICATES are legal without `unique_items` — which is what makes `unique_items` mean something', () => {
        expect(enumArray.Validatable.validate(view(ENVIRONMENTS), ['dev', 'dev'])).toBeNull();
        expect(enumArray.ConstraintValidatable.validateConstraints(view(ENVIRONMENTS), ['dev', 'dev'])).toEqual([]);
    });
});

describe('enum[] — array constraints reuse the shared checker', () => {
    it('enforces `unique_items`', () => {
        const errors = enumArray.ConstraintValidatable.validateConstraints(
            view(ENVIRONMENTS, { unique_items: true }), ['dev', 'dev'],
        );
        expect(errors).toHaveLength(1);
        expect(errors[0]?.constraint).toBe('unique_items');
    });

    it('enforces `min_items` and `max_items`', () => {
        expect(enumArray.ConstraintValidatable.validateConstraints(
            view(ENVIRONMENTS, { min_items: 2 }), ['dev'],
        )[0]?.constraint).toBe('min_items');
        expect(enumArray.ConstraintValidatable.validateConstraints(
            view(ENVIRONMENTS, { max_items: 1 }), ['dev', 'prod'],
        )[0]?.constraint).toBe('max_items');
    });

    it('does not length-check a non-array — the `reference[]` guard, not a cast', () => {
        // A `value as unknown[]` here would length-check a STRING as a collection.
        expect(enumArray.ConstraintValidatable.validateConstraints(
            view(ENVIRONMENTS, { min_items: 2 }), 'dev',
        )).toEqual([]);
    });
});

describe('enum[] — the MCP tool schema the model sees', () => {
    it('emits a NATIVE z.enum over the options, so the members survive serialization', () => {
        const schema = enumArray.ZodProducing.zodSchema(view(ENVIRONMENTS));
        expect(schema.safeParse(['dev', 'prod']).success).toBe(true);
        expect(schema.safeParse(['stagng']).success).toBe(false);
        expect(schema.safeParse([]).success).toBe(true);
    });

    it('the members reach the SERIALIZED schema, not just the parse result', () => {
        // A past regression: `format: phone` lost its `pattern` from the tool schema
        // because `.regex()` became `.refine()`, and no parse-level test could see it —
        // `.refine()` still rejects, so every `safeParse` assertion stayed green while the
        // model lost the information. Assert the serialized shape, which is what the LLM
        // actually receives.
        const json = JSON.stringify(toJSONSchema(
            enumArray.ZodProducing.zodSchema(view(ENVIRONMENTS)),
        ));
        for (const member of ENVIRONMENTS) expect(json).toContain(member);
    });
});

describe('enum[] — the DECLARATION rule (FR-004)', () => {
    it('REFUSES every value when the field declares no vocabulary', () => {
        // Not a skip. `if (view.options)` used to guard the item loop, so an `enum[]` whose
        // vocabulary never reached the `options` column accepted any list of strings — the
        // closed set became an open one wearing the type's name. Reachable: the importer
        // resolves `options_from` against the entity set it is HANDED, so an import that does
        // not carry the referenced entity resolves to nothing. `parsePlan` already refuses
        // "to decode a closed set against nothing"; both boundaries agree now.
        const noVocabulary = { name: 'field_keys' };
        expect(enumArray.Validatable.validate(noVocabulary, ['not_a_field', 'anything'])).not.toBeNull();
        expect(enumArray.Validatable.validate(noVocabulary, ['not_a_field'])?.message)
            .toContain('declares no vocabulary');
        // An EMPTY value is refused too, and deliberately: the field is a contract defect, and
        // fail-closed means no write to it succeeds until the contract is fixed.
        expect(enumArray.Validatable.validate(noVocabulary, [])).not.toBeNull();
        expect(enumArray.Validatable.validate({ name: 'x', options: [] }, ['whatever'])).not.toBeNull();
    });

    it('refuses a declaration with no options', () => {
        expect(enumArray.DeclarationValidatable.validateDeclaration({})).not.toBeNull();
    });

    it('refuses an EMPTY options list', () => {
        // An empty vocabulary admits nothing, so the field could never hold a non-empty
        // value. That is a mistake at authoring time, not a valid "deny everything".
        expect(enumArray.DeclarationValidatable.validateDeclaration({ options: [] })).not.toBeNull();
    });

    it('refuses DUPLICATE options', () => {
        expect(enumArray.DeclarationValidatable.validateDeclaration(
            { options: ['dev', 'dev'] },
        )).not.toBeNull();
    });

    it('accepts a well-formed declaration', () => {
        expect(enumArray.DeclarationValidatable.validateDeclaration(
            { options: [...ENVIRONMENTS] },
        )).toBeNull();
    });
});

describe('enum[] — registry metadata', () => {
    it('is json-backed and jsonb-stored, like the collection that already exists', () => {
        expect(enumArray.meta.backing).toBe('json');
        expect(enumArray.meta.storage).toBe('jsonb');
        expect(enumArray.meta.referential).toBe(false);
        expect(enumArray.meta.temporal).toBeNull();
    });

    it('declares NO SqlComparable — a collection has no scalar order', () => {
        // `reference[]`, the existing collection, declares none either. Declaring one would
        // send this type to the ordering seam an earlier fix gave scalars, where a jsonb blob
        // has no meaningful `compareAs`.
        expect((enumArray as { SqlComparable?: unknown }).SqlComparable).toBeUndefined();
    });
});
