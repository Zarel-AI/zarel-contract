// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ADR-0122 Phase C — the `duration` field type is a first-class, number-backed
 * semantic type with a closed, type-aware `constraints` entry (numeric bounds +
 * `non_negative`). These parser tests pin the authoring surface.
 */
import { FieldSchema } from '../src/parser';

const ok = (field: unknown): void => expect(FieldSchema.safeParse(field).success).toBe(true);
const bad = (field: unknown): void => expect(FieldSchema.safeParse(field).success).toBe(false);

describe('ADR-0122 — `duration` field type', () => {
    it('accepts a bare duration field', () => {
        ok({ name: 'timeout', type: 'duration' });
    });

    it('accepts duration numeric constraints + non_negative', () => {
        ok({ name: 'min_duration', type: 'duration', constraints: { minimum: 0, maximum: 86400000, non_negative: true } });
        ok({ name: 'step', type: 'duration', constraints: { multiple_of: 60000 } });
    });

    it('accepts a computed duration field (compute block)', () => {
        ok({ name: 'slot', type: 'duration', compute: { expression: 'end_date - start_date', strategy: 'read' } });
    });

    it('accepts an optional config display unit (rendering only)', () => {
        ok({ name: 'timeout', type: 'duration', config: { display_unit: 'hours' } });
    });

    it('rejects a string-family constraint key on a duration', () => {
        bad({ name: 'timeout', type: 'duration', constraints: { pattern: '^\\d+$' } });
        bad({ name: 'timeout', type: 'duration', constraints: { max_length: 5 } });
    });

    it('rejects an unknown constraint key (typo) on a duration', () => {
        bad({ name: 'timeout', type: 'duration', constraints: { non_negativ: true } });
        bad({ name: 'timeout', type: 'duration', constraints: { minimumm: 0 } });
    });

    it('accepts `unique` on a duration (shared base key)', () => {
        ok({ name: 'timeout', type: 'duration', constraints: { unique: true } });
    });
});
