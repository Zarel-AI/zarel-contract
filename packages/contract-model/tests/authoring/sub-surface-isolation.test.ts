// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Sub-surface isolation typing-fitness test (Spec C / US1 / T011).
 *
 * Asserts the *directional* isolation invariants between the four authoring
 * sub-surfaces. `lint-projection-closure`'s `authoringImport` rule
 * enforces the broad/narrow boundary by import path; this file asserts what
 * each sub-surface DOES and DOES NOT export.
 *
 * The assertions are compile-time only — ts-jest fails the test if any
 * `@ts-expect-error` line lacks a real type error, which would mean the
 * isolation has regressed.
 */

// ----------------------------------------------------------------------------
// /schemas — type-shape surface; does NOT export the parser's validate*
// functions (those live in /validators).
// ----------------------------------------------------------------------------

// Positive: type aliases are importable from /schemas.
import type {
    ContractEntity,
    FieldRecord,
    PolicyRecord,
    EntityRecord,
    RoleDefinition,
    RoleRecord,
} from '../../src/authoring/schemas/index.js';

// Negative: ContractParser lives in /validators, not /schemas.
// @ts-expect-error /schemas does not re-export the parser class
import { ContractParser as _ContractParser_from_schemas } from '../../src/authoring/schemas/index.js';

// ----------------------------------------------------------------------------
// /validators — Zod schemas + parser; type aliases reachable transitively
// from parser exports but the canonical type-shape surface is /schemas.
// ----------------------------------------------------------------------------

// Positive: the parser class is importable.
import { ContractParser } from '../../src/authoring/validators/index.js';

// ----------------------------------------------------------------------------
// /registries — enum-like type aliases; no runtime values today.
// ----------------------------------------------------------------------------

// Positive: PolicyAction type alias is importable from /registries.
import type { PolicyAction, FieldType } from '../../src/authoring/registries/index.js';

// Negative: EntitySerializer is a class (runtime value) that lives in
// /conversions — not /registries.
// @ts-expect-error /registries does not re-export the serializer class
import { EntitySerializer as _ES_from_registries } from '../../src/authoring/registries/index.js';

// ----------------------------------------------------------------------------
// /conversions — EntitySerializer.
// ----------------------------------------------------------------------------

// Positive: EntitySerializer is importable.
import { EntitySerializer } from '../../src/authoring/conversions/index.js';

// ----------------------------------------------------------------------------
// Runtime test: the file compiles. Jest needs at least one runtime assertion
// to satisfy `passWithNoTests: false` semantics.
// ----------------------------------------------------------------------------

describe('authoring sub-surface isolation', () => {
    it('compiles with the expected re-export boundary', () => {
        // Compile-time assertions above are the actual test. The runtime check
        // here just exercises the imported runtime values so the bundler keeps
        // the imports in scope (so ts-jest validates the @ts-expect-error lines).
        expect(typeof ContractParser).toBe('function');
        expect(typeof EntitySerializer).toBe('function');
    });

    it('exposes type-shape symbols from /schemas', () => {
        // Type-level assertions: these compile to nothing at runtime but
        // require the imports above to resolve at compile time.
        const _e: ContractEntity | undefined = undefined;
        const _f: FieldRecord | undefined = undefined;
        const _p: PolicyRecord | undefined = undefined;
        const _r: EntityRecord | undefined = undefined;
        const _cr: RoleDefinition | undefined = undefined;
        const _rr: RoleRecord | undefined = undefined;
        const _pa: PolicyAction | undefined = undefined;
        const _ft: FieldType | undefined = undefined;
        expect([_e, _f, _p, _r, _cr, _rr, _pa, _ft].length).toBe(8);
    });
});
