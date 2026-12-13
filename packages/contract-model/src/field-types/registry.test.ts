// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Field-Type Capability Registry unit tests (ADR-0124 step 1).
 *
 * These pin the registry against a FROZEN oracle written out by hand here, so a wrong
 * or drifted metadatum fails CI (QI-003). The frozen sets are the non-regression proof:
 * they are the ground truth the derived unions must equal byte-identically.
 */
import {
    FIELD_TYPE_NAMES,
    FIELD_TYPE_DEFINITIONS,
    metas,
    meta,
    namesWhere,
    all,
    get,
    type FieldTypeName,
    type BackingPrimitive,
    type StorageKind,
    type TemporalDimension,
} from './index.js';

// ── The frozen oracle: the 16 types, in canonical order, with verified metadata ──
const EXPECTED: ReadonlyArray<{
    name: FieldTypeName;
    backing: BackingPrimitive;
    storage: StorageKind;
    temporal: TemporalDimension | null;
}> = [
    { name: 'string', backing: 'string', storage: 'text', temporal: null },
    { name: 'number', backing: 'number', storage: 'number', temporal: null },
    { name: 'boolean', backing: 'boolean', storage: 'boolean', temporal: null },
    { name: 'enum', backing: 'string', storage: 'text', temporal: null },
    // `enum[]` — the closed value list. json/jsonb like every other collection, and placed
    // beside its scalar for the same reason `reference[]` sits beside `reference`.
    { name: 'enum[]', backing: 'json', storage: 'jsonb', temporal: null },
    { name: 'date', backing: 'string', storage: 'instant', temporal: 'instant' },
    { name: 'datetime', backing: 'string', storage: 'instant', temporal: 'instant' },
    { name: 'time', backing: 'string', storage: 'text', temporal: 'time-of-day' },
    { name: 'period', backing: 'string', storage: 'text', temporal: 'calendar-span' },
    { name: 'duration', backing: 'number', storage: 'number', temporal: 'span' },
    { name: 'reference', backing: 'number', storage: 'number', temporal: null },
    { name: 'reference[]', backing: 'json', storage: 'jsonb', temporal: null },
    { name: 'currency', backing: 'json', storage: 'jsonb', temporal: null },
    { name: 'address', backing: 'json', storage: 'jsonb', temporal: null },
    { name: 'geolocation', backing: 'json', storage: 'jsonb', temporal: null },
    { name: 'markdown', backing: 'string', storage: 'text', temporal: null },
];

describe('field-type registry — vocabulary', () => {
    it('FIELD_TYPE_NAMES is the 16 canonical names in canonical order', () => {
        expect([...FIELD_TYPE_NAMES]).toEqual(EXPECTED.map((e) => e.name));
    });

    it('has exactly 16 definitions with unique names', () => {
        expect(FIELD_TYPE_DEFINITIONS).toHaveLength(16);
        expect(new Set(FIELD_TYPE_NAMES).size).toBe(16);
    });

    it('metas() returns every definition in canonical order', () => {
        expect(metas().map((d) => d.name)).toEqual(EXPECTED.map((e) => e.name));
    });
});

describe('field-type registry — metadata tables (QI-003, pinned per type)', () => {
    it.each(EXPECTED)('$name has backing=$backing, storage=$storage, temporal=$temporal', (row) => {
        const def = meta(row.name);
        expect(def.backing).toBe(row.backing);
        expect(def.storage).toBe(row.storage);
        expect(def.temporal).toBe(row.temporal);
    });
});

describe('field-type registry — cross-field consistency invariants', () => {
    it('storage === "instant"  ⇔  temporal === "instant"  (exactly {date, datetime})', () => {
        const instantStorage = namesWhere((d) => d.storage === 'instant');
        const instantTemporal = namesWhere((d) => d.temporal === 'instant');
        expect([...instantStorage]).toEqual(['date', 'datetime']);
        expect([...instantTemporal]).toEqual(['date', 'datetime']);
    });

    it('backing === "number"  ⇔  storage === "number"  (exactly {number, duration, reference})', () => {
        expect([...namesWhere((d) => d.backing === 'number')]).toEqual(['number', 'duration', 'reference']);
        expect([...namesWhere((d) => d.storage === 'number')]).toEqual(['number', 'duration', 'reference']);
    });

    it('every temporal type is string- or number-backed (no json-backed temporal)', () => {
        for (const d of metas()) {
            if (d.temporal !== null) {
                expect(['string', 'number']).toContain(d.backing);
            }
        }
    });
});

describe('field-type registry — query surface', () => {
    it('meta(name) returns the matching definition', () => {
        expect(meta('currency')).toEqual({ name: 'currency', backing: 'json', storage: 'jsonb', temporal: null, uniqueKey: 'text', referential: false, arithmetic: 'coded-amount' });
    });

    it('namesWhere(temporal !== null) === the five temporal types', () => {
        expect([...namesWhere((d) => d.temporal !== null)]).toEqual([
            'date', 'datetime', 'time', 'period', 'duration',
        ]);
    });

    it('namesWhere(instant | time-of-day) === TemporalKind set {date, datetime, time}', () => {
        // This predicate is textually identical to the type-level Extract that derives
        // `TemporalKind` in data-access, so this runtime check faithfully proves the type members.
        expect([...namesWhere((d) => d.temporal === 'instant' || d.temporal === 'time-of-day')]).toEqual([
            'date', 'datetime', 'time',
        ]);
    });

    it('namesWhere over an empty predicate is empty; over always-true is all 16', () => {
        expect(namesWhere(() => false)).toHaveLength(0);
        expect(namesWhere(() => true)).toHaveLength(16);
    });
});

describe('field-type MODULE registry (ADR-0125, QI-003 runtime companion to the compile-time check)', () => {
    it('all() has exactly one module per FieldTypeName, in canonical order', () => {
        expect(all().map((m) => m.meta.name)).toEqual([...FIELD_TYPE_NAMES]);
        expect(all()).toHaveLength(16);
    });

    it('get(name) resolves the module for every name (total)', () => {
        for (const name of FIELD_TYPE_NAMES) {
            expect(get(name).meta.name).toBe(name);
        }
    });

    it('every module implements the universal three capabilities', () => {
        for (const m of all()) {
            expect(typeof m.Validatable.validate).toBe('function');
            expect(typeof m.ZodProducing.zodSchema).toBe('function');
            expect(typeof m.Constrainable.constraintSchema).toBe('function');
        }
    });

    it('opt-in capabilities land only where the matrix declares them', () => {
        // The frozen matrix. Each array is in REGISTRY order, and each line is the review step for
        // a capability spreading: a module gaining one has to be argued for here.
        //
        // `SqlComparable` grew past the temporals on 2026-08-17. It was {date, datetime, time} when
        // it described only "how does a temporal compare in SQL"; the three number-STORED types
        // declare it now because ORDERING needed a discipline for non-temporal fields too — a JSONB
        // extraction is text, so those columns sorted 10 before 9. `compareAs: 'numeric'` is that
        // discipline, and the capability is no longer temporal-only.
        //
        // `reference` was MISSING from the first version of this list, and a review caught it: the
        // discipline had been declared on the two types the defect was reported against rather than
        // on the registry fact that distinguishes them (`meta.storage === 'number'`), which
        // `reference` also carries. `ordering-discipline.test.ts` derives the set from that fact, so
        // this hand-written line is the review step and that one is the closure.
        expect(all().filter((m) => m.SqlComparable).map((m) => m.meta.name))
            .toEqual(['number', 'date', 'datetime', 'time', 'duration', 'reference']);
        // TemporalArithmetic is unchanged, and the DIFFERENCE from the line above is the point:
        // `duration`/`period` are temporal in the algebra, and `number` is SQL-comparable without
        // being temporal at all. The two sets were never the same question.
        expect(all().filter((m) => m.TemporalArithmetic).map((m) => m.meta.name))
            .toEqual(['date', 'datetime', 'time', 'period', 'duration']);
        // `enum[]` joins on the SAME argument that put `enum` here: a closed set whose vocabulary
        // is absent is not a closed set, so the declaration must be refused at publish (FR-004).
        expect(all().filter((m) => m.DeclarationValidatable).map((m) => m.meta.name))
            .toEqual(['enum', 'enum[]', 'currency']);
        // ADR-0125 §D5: value conformance against the author's `constraints`. Absent on exactly the
        // types whose `constraints` admit no value-shape keys (boolean, enum, period, reference,
        // address, geolocation) — where the ABSENCE is the answer consumers dispatch on, replacing
        // a hand-written partial map keyed by field-type string.
        expect(all().filter((m) => m.ConstraintValidatable).map((m) => m.meta.name))
            .toEqual(['string', 'number', 'enum[]', 'date', 'datetime', 'time', 'duration', 'reference[]', 'currency', 'markdown']);
    });
});
