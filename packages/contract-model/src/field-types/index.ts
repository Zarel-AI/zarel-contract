// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `@zarel-ai/contract-model/field-types` — the Field-Type Capability Registry public surface.
 * The vocabulary + structural metadata live in the
 * zero-import leaf `vocabulary.ts`; the pure capability interfaces in `capabilities.ts`;
 * the per-type behavior in `types/*.ts`; and `registry.ts` assembles the modules into the
 * `all()`/`get()` query surface + the derived handler maps.
 *
 * Metadata-only consumers (data-access, record-service) should import the leaf directly
 * (`@zarel-ai/contract-model/field-types/vocabulary`) so they pull zero transitive code;
 * this barrel re-exports both surfaces for convenience.
 */

// ── Vocabulary + structural metadata (the zero-import leaf) ──────────────────────────
export type {
    BackingPrimitive,
    StorageKind,
    TemporalDimension,
    ArithmeticKind,
    UniqueKeyKind,
    FieldTypeName,
    FieldTypeMeta,
    NamesWithTemporalDimension,
    TemporalFieldTypeName,
    NamesWithArithmetic,
    FieldValidationError,
} from './vocabulary.js';
export {
    FIELD_TYPE_DEFINITIONS,
    FIELD_TYPE_NAMES,
    metas,
    meta,
    namesWhere,
    makeError,
} from './vocabulary.js';

// ── Capability interfaces (the module contract) ──────────────────────────────────────
export type {
    FieldView,
    Validatable,
    ZodProducing,
    Constrainable,
    ConstraintValidatable,
    SqlComparable,
    TemporalArithmetic,
    CodedMagnitude,
    CodedAggregateSql,
    SqlText,
    TextRenderable,
    FieldDeclarationView,
    DeclarationValidatable,
    ClosedSet,
    IdentifiesPerson,
    FieldTypeModule,
} from './capabilities.js';

// ── Registry (module assembly + query surface) ───────────────────────────────────────
export { all, get, has, assemble, declarationValidators, codedMagnitudeHandler, codedAggregateSqlOf, renderValueText, jsonSchemaOf, holdsText, membersOf, memberTypeOf, recordReachOf } from './registry.js';
export { normalizeNumericLiteral } from './numeric-literal.js';
export { MONEY_FRACTION_DIGITS } from './types/currency-arithmetic.js';

// ── The `constraints.format` vocabulary ───────────────────────────────────────────────
//
// Exported for ONE reason, and it is worth naming because these were briefly published with no
// consumer at all (a published surface is harder to withdraw than to add):
// `mcp-server`'s `format-hints-reach-the-model.test.ts` derives its cases from this vocabulary, so
// a newly implemented format is covered the day it becomes authorable rather than the day someone
// remembers. Deriving that from a list typed in the test would be the duplicate the vocabulary
// exists to remove.
//
// `isStringFormatName` stays internal — its three callers are all inside `field-types/`.
export type { StringFormatSpec, StringFormatName } from './string-formats.js';
export { STRING_FORMATS, STRING_FORMAT_NAMES } from './string-formats.js';

// ── `constraints` evaluation (one predicate for every surface) ────────────────────────
export { claimsUnique, uniqueWhereOf } from './unique-declaration.js';
export type { ConstrainedField } from './constraint-validation.js';
export { validateFieldConstraints, MAX_COMPOSITION_DEPTH } from './constraint-validation.js';

// ── The injected client-side checker ──────────────────────────────────────────────────
//
// The React form library may not import any `@zarel-ai/*` package, so
// the form receives this predicate through a port its host satisfies — the same shape as
// `<PrimitivesProvider>`. `checkFieldConstraints` answers the form's actual question ("is my
// verdict complete?"), which `validateFieldConstraints` cannot: it flattens the two channels
// because a 422 reports one list.
export type { ConstraintViolation, ConstraintCheck } from './constraint-validation.js';
export {
    checkFieldConstraints,
    deferredConstraints,
    fieldConstraintChecker,
    UNEVALUATED_CONSTRAINTS,
} from './constraint-validation.js';
