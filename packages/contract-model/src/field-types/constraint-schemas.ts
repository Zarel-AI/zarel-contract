// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Field-type `constraints`-block schemas (closed + type-aware) — the L0 home
 * of the pure Zod builders each type's `Constrainable.constraintSchema()` returns.
 * Relocated from `parser/entity-schemas.ts` so a type module OWNS its
 * constraint schema; `entity-schemas` imports these to keep `CONSTRAINTS_BY_TYPE` +
 * `FieldConstraintsSchema` working until the derived assembly lands.
 *
 * Import surface: `zod` plus two zero-import siblings — `string-formats.ts` (the
 * `format` vocabulary this closes over) and `vocabulary.ts` (the composition depth ceiling shared
 * with the evaluator). Still pure: no I/O, no @zarel-ai package.
 */
import { z } from 'zod';
import { STRING_FORMAT_NAMES } from './string-formats.js';
import { MAX_COMPOSITION_DEPTH } from './vocabulary.js';

// `constraints` is closed (`.strict()`) + type-aware: each field type admits only the
// value-shape keys meaningful to it, plus `unique` (top-level only) and the composition
// operators. Keys are snake_case (repo house style).
//
// Composition operators (`all_of`/`any_of`/`one_of`/`not`) are admitted on every type and
// nest recursively — their sub-schemas are the SAME closed per-type value constraints, so a
// typo inside a composition branch is rejected too.
//
// `unique` is deliberately TOP-LEVEL-ONLY: uniqueness is enforced by reading
// `constraints.unique` at the top level (the DB reflection trigger + the app-level
// pre-check), so a `unique` nested inside a composition branch would be a silent no-op. The
// nested schema omits `unique`, so such a mis-authoring is rejected at publish (fail-loud).
function nestedConstraints(shape: z.ZodRawShape): z.ZodTypeAny {
    const schema: z.ZodTypeAny = z.lazy(() => z.object({
        ...shape,
        all_of: z.array(schema).optional(),
        any_of: z.array(schema).optional(),
        one_of: z.array(schema).optional(),
        not: schema.optional(),
    }).strict());
    return schema;
}

/**
 * The composition nesting an author may declare is capped at what the evaluator will walk
 * (`MAX_COMPOSITION_DEPTH`, from the leaf both read).
 *
 * Before this, `nestedConstraints`' `z.lazy` recursion accepted ANY depth while
 * `constraint-validation.ts` stopped at 5 — so a contract nesting deeper published clean and then
 * refused every write to that field, with a `composition` error the author had no way to have
 * anticipated. A refinement rather than a depth-unrolled schema, deliberately: unrolling five
 * levels inline would replace one `$ref` with five copies in the generated `schema.json` for no
 * gain in what is accepted.
 */
function assertCompositionDepth(rules: unknown, depth: number, ctx: z.RefinementCtx): void {
    if (rules === null || typeof rules !== 'object') return;
    if (depth > MAX_COMPOSITION_DEPTH) {
        ctx.addIssue({
            code: 'custom',
            message: `composition nesting exceeds the supported depth of ${MAX_COMPOSITION_DEPTH}`,
        });
        return;
    }
    const block = rules as Record<string, unknown>;
    for (const op of ['all_of', 'any_of', 'one_of'] as const) {
        const branches = block[op];
        if (Array.isArray(branches)) {
            for (const branch of branches) assertCompositionDepth(branch, depth + 1, ctx);
        }
    }
    if (block.not !== undefined) assertCompositionDepth(block.not, depth + 1, ctx);
}

function topConstraints(shape: z.ZodRawShape, topOnly: z.ZodRawShape = {}): z.ZodTypeAny {
    const nested = nestedConstraints(shape);
    return z.object({
        ...shape,
        ...topOnly,
        unique: z.boolean().optional(),
        unique_where: z.string().min(1).optional(),
        all_of: z.array(nested).optional(),
        any_of: z.array(nested).optional(),
        one_of: z.array(nested).optional(),
        not: nested.optional(),
    }).strict().superRefine((declared, ctx) => {
        assertCompositionDepth(declared, 0, ctx);
        // A schema's own refinement, not a predicate: `unique` and `unique_where` are enforced by the database, so they stay out of EVALUATED.
        if (declared.unique_where !== undefined && declared.unique !== true) {
            ctx.addIssue({ code: 'custom', path: ['unique_where'], message: '`unique_where` narrows a claim and needs `unique: true` beside it' });
        }
    });
}

// `format` is CLOSED to the set something actually enforces (`string-formats.ts`). It was
// `z.string()`, so `format: slug` — or `iso8601`, or a typo — published clean and validated
// nowhere: the author's intent recorded, accepted and dropped. The enum is DERIVED from the
// format map, never listed here, so a format becomes authorable in the same edit that
// implements it and cannot become authorable without one. Measured before closing: all 13
// `constraints.format` sites across the shipped contracts are `email` (10) or `phone` (3),
// so nothing authored today is rejected by the closure.
export const StringConstraintsSchema = topConstraints({
    pattern: z.string().optional(),
    min_length: z.number().int().nonnegative().optional(),
    max_length: z.number().int().nonnegative().optional(),
    format: z.enum(STRING_FORMAT_NAMES).optional(),
});

export const NumberConstraintsSchema = topConstraints({
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    exclusive_minimum: z.number().optional(),
    exclusive_maximum: z.number().optional(),
    multiple_of: z.number().optional(),
});

/** An ISO 4217 code as a `currency` value carries it (`currency_code`): three capital letters. */
export const CurrencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, 'must be an ISO 4217 code: three capital letters');

/**
 * `currency`: the numeric bounds, which apply to `.amount`, plus `currency_codes` — the codes the field may
 * hold, enforced at every write and read by a publish, which judges a payment block against them. Like `unique`
 * it is TOP-LEVEL-ONLY: a `currency_codes` nested in a composition branch (`not: { currency_codes }`) would be
 * enforced by nothing the publish reads, so the nested schema omits it and a mis-authoring is rejected.
 */
export const CurrencyConstraintsSchema = topConstraints({
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    exclusive_minimum: z.number().optional(),
    exclusive_maximum: z.number().optional(),
    multiple_of: z.number().optional(),
}, {
    currency_codes: z.array(CurrencyCodeSchema).min(1).max(32)
        .refine((codes) => new Set(codes).size === codes.length, { message: 'a currency code is listed twice' }).optional(),
});

// `duration` (number-backed, milliseconds) admits the numeric bounds
// plus `non_negative` (a time span is conventionally ≥ 0). A dedicated schema (vs
// reusing NumberConstraintsSchema) keeps `non_negative` type-honest to durations.
export const DurationConstraintsSchema = topConstraints({
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    exclusive_minimum: z.number().optional(),
    exclusive_maximum: z.number().optional(),
    multiple_of: z.number().optional(),
    non_negative: z.boolean().optional(),
});

export const ArrayConstraintsSchema = topConstraints({
    min_items: z.number().int().nonnegative().optional(),
    max_items: z.number().int().nonnegative().optional(),
    unique_items: z.boolean().optional(),
});

// `time` (a time-of-day, `HH:mm:ss[.fff]`) admits ordered bounds
// `minimum`/`maximum` (each a strict `time` string) — type-honest, like `duration` got its
// own schema rather than borrowing the number one. `pattern`/`min_length` (string-family)
// and numeric bounds are NOT valid for a time-of-day; the `.strict()` object rejects them.
// The bound MUST be a well-formed, in-range time-of-day — validated here at PUBLISH so a
// malformed bound (`"17:00"`, `"25:00:00"`, `"noon"`) is rejected loud rather than silently
// no-op'd at record time. The pattern's character classes encode h 00-23 / m 00-59 / s 00-59
// so no separate range check is needed. The record-validation composition seam additionally
// fails loud on an unparseable bound (belt-and-suspenders).
const TIME_OF_DAY_PATTERN = /^([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,3})?$/;
const timeBound = z.string().regex(TIME_OF_DAY_PATTERN, 'must be a time-of-day HH:mm:ss[.fff]');
export const TimeConstraintsSchema = topConstraints({
    minimum: timeBound.optional(),
    maximum: timeBound.optional(),
});

// Types with no value-shape keys of their own still admit `unique` + composition.
export const BaseConstraintsSchema = topConstraints({});

// Declared field type for `constraints`: a union of the closed per-type shapes.
// This keeps the GENERATED public schema (`schema.json`) closed — it serializes
// to an `anyOf` of `additionalProperties:false` objects, not an open bag — while
// the type-LINKAGE (which shape belongs to which field type) is enforced by the
// superRefine on FieldSchema (a refinement, not expressible in JSON Schema).
export const FieldConstraintsSchema = z.union([
    StringConstraintsSchema,
    NumberConstraintsSchema,
    CurrencyConstraintsSchema,
    DurationConstraintsSchema,
    TimeConstraintsSchema,
    ArrayConstraintsSchema,
    BaseConstraintsSchema,
], {
    // Since zod 4.5 an unrecognised key no longer aborts a union branch, so a block that matches
    // one shape and fails only that shape's refinements (the composition depth above) was answered
    // with a bare `invalid_union`, "Invalid input", and the author lost the reason. The one branch
    // whose every issue is a refinement is the shape the block IS: its message is the answer.
    error: (issue) => {
        if (issue.code !== 'invalid_union') return undefined;
        const refinedOnly = issue.errors.filter((branch) => branch.length > 0 && branch.every((i) => i.code === 'custom'));
        const [only] = refinedOnly;
        return refinedOnly.length === 1 && only !== undefined ? only.map((i) => i.message).join('; ') : undefined;
    },
});
