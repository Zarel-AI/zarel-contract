// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0121 QI-002 — the closed constraints schema is enforced on the DIRECT
 * field-mutation persistence path too, not only YAML publish. `assertSupportedConstraints`
 * is the seam belt (mirrors `assertSupportedBinding`) called by the data-access
 * `createField` and `updateField` write seams, so a typo /
 * type-mismatched / illegally-nested constraint cannot be silently stored via the
 * admin field-mutation API. This test proves the belt rejects the same inputs the
 * parser's `superRefine` rejects (see `constraints-closed-schema.test.ts`).
 */

import { assertSupportedConstraints } from '../src/parser/entity-schemas';

describe('assertSupportedConstraints — mutation-seam belt (ADR-0121 QI-002)', () => {
    it('accepts valid, type-appropriate constraints (incl. top-level unique + composition)', () => {
        expect(() => assertSupportedConstraints('string', { pattern: '^x$', min_length: 1, unique: true })).not.toThrow();
        expect(() => assertSupportedConstraints('number', { minimum: 0, maximum: 9, exclusive_minimum: -1 })).not.toThrow();
        expect(() => assertSupportedConstraints('string', { any_of: [{ pattern: '^a$' }, { pattern: '^b$' }] })).not.toThrow();
        // absent / empty is a no-op
        expect(() => assertSupportedConstraints('string', undefined)).not.toThrow();
        expect(() => assertSupportedConstraints('string', {})).not.toThrow();
    });

    it('rejects an unknown constraint key (typo) — the D2 open-bag hole, closed on the mutation path', () => {
        expect(() => assertSupportedConstraints('string', { min_lengthh: 3 })).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/min_lengthh|constraints/)]) }));
    });

    it('rejects a key not valid for the field type', () => {
        expect(() => assertSupportedConstraints('number', { pattern: '^x$' })).toThrow();
        expect(() => assertSupportedConstraints('string', { minimum: 0 })).toThrow();
    });

    it('rejects `unique` nested inside a composition branch (top-level-only predicate)', () => {
        expect(() => assertSupportedConstraints('string', { any_of: [{ unique: true }] })).toThrow();
    });

    it('rejects constraints for a field type with no registered schema', () => {
        // `duration` is now a registered type (ADR-0122); use a genuinely unknown type.
        expect(() => assertSupportedConstraints('nonexistent_type', { minimum: 0 })).toThrow(expect.objectContaining({ errors: expect.arrayContaining([expect.stringMatching(/no constraint schema/)]) }));
    });
});
