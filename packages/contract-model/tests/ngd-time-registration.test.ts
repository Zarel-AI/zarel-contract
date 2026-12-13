// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * NG-D QI-001 (contract layer) — `time` is registered in the canonical field-type registry,
 * the parser enum, and the closed constraint map, and its constraints are type-honest
 * (ADR-0122 NG-D §4/§5). The `CONSTRAINTS_BY_TYPE` totality assertion fails loud if any
 * `ENTITY_FIELD_TYPES` member (now including `time`) lacks a registered constraint schema.
 */
import { FieldSchema, ENTITY_FIELD_TYPES, assertSupportedConstraints } from '../src/parser/entity-schemas';

describe('NG-D time — contract registration (QI-001)', () => {
    it('time is in the canonical ENTITY_FIELD_TYPES registry', () => {
        expect(ENTITY_FIELD_TYPES).toContain('time');
    });

    it('the parser FieldSchema accepts type: time', () => {
        const parsed = FieldSchema.parse({ name: 'opens_at', type: 'time' });
        expect(parsed.type).toBe('time');
    });

    it('CONSTRAINTS_BY_TYPE is TOTAL over ENTITY_FIELD_TYPES (a missing schema throws)', () => {
        // assertSupportedConstraints throws "no constraint schema is registered" for an
        // unregistered type; a `unique` predicate is valid on every type via topConstraints.
        for (const type of ENTITY_FIELD_TYPES) {
            expect(() => assertSupportedConstraints(type, { unique: true })).not.toThrow();
        }
    });
});

describe('NG-D time — type-honest constraints (QI-001 / §4)', () => {
    it('accepts ordered bounds minimum/maximum on a time field', () => {
        expect(() => assertSupportedConstraints('time', { minimum: '06:00:00', maximum: '23:59:59' })).not.toThrow();
        const field = FieldSchema.parse({
            name: 'closes_at',
            type: 'time',
            constraints: { minimum: '06:00:00', maximum: '23:59:59', unique: true },
        });
        expect(field.constraints).toBeTruthy();
    });

    it('rejects string-family / numeric keys that are not valid for a time-of-day', () => {
        expect(() => assertSupportedConstraints('time', { pattern: '\\d+' })).toThrow();
        expect(() => assertSupportedConstraints('time', { min_length: 3 })).toThrow();
        // FieldSchema.superRefine likewise rejects a mistyped constraint on a time field
        expect(() => FieldSchema.parse({ name: 'x', type: 'time', constraints: { pattern: 'x' } })).toThrow();
    });

    it('rejects a malformed / out-of-range time BOUND at publish (no silent no-op at record time)', () => {
        // A bound must be a well-formed, in-range time-of-day — caught at publish, not silently
        // skipped when the record-time comparator fails to parse it.
        for (const bad of ['17:00', 'noon', '25:00:00', '12:60:00', '9:00:00']) {
            expect(() => assertSupportedConstraints('time', { maximum: bad })).toThrow();
            expect(() => FieldSchema.parse({ name: 'c', type: 'time', constraints: { maximum: bad } })).toThrow();
        }
        // well-formed bounds pass
        expect(() => assertSupportedConstraints('time', { minimum: '06:00:00', maximum: '23:59:59.999' })).not.toThrow();
    });

    it('round-trips a time field through the parser (parse → same shape)', () => {
        const input = { name: 'daily_cutoff', type: 'time' as const, required: true };
        const parsed = FieldSchema.parse(input);
        expect(parsed).toMatchObject({ name: 'daily_cutoff', type: 'time', required: true });
    });
});
