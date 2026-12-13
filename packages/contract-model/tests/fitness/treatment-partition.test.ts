// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-002 GATE (ADR-0138 D3 / FR-003, spec T011) — a profile can NEVER carry a
 * rail, and that is enforced by the TYPE PARTITION, not by the resolver ignoring
 * it.
 *
 *     Treatment = Mergeable ⊕ { profiles, rails }
 *       Mergeable = behaviour + presentation   → profiles: Partial<Mergeable>
 *       Rails     = { coercion, safety }       → applied AFTER the merge
 *
 * ## Why the relocation needs a gate at all
 *
 * Rails were never merge inputs — `resolveEffectiveTreatment` merges baseline ⊕
 * profile and only then does `applyCoercion` act on the result. That ordering is
 * a fact about the OLD shape, where the rails reached `applyCoercion` as a
 * separate argument and could not possibly enter the merge. Moving them inside
 * `treatment` is precisely what makes it possible to break, so the partition is
 * typed rather than documented.
 *
 * ## Reject, not ignore
 *
 * "Accepted but silently ignored" is explicitly not acceptable: it reproduces the
 * exact defect this ADR records for `runtime.auth` — a surface admitting a key
 * the system does nothing with, so an author writes `profiles[].coercion` and
 * gets silence instead of an error.
 *
 * This is NOT free once the rails simply live elsewhere. Measured before the
 * change, `ProfileSchema.safeParse({ name: 'terse', coercion: {…} })` SUCCEEDED
 * and silently dropped `coercion`, because the schema was a non-strict
 * `z.object` — zod strips unknown keys rather than rejecting them. So excluding
 * rails from the profile's field set is necessary but NOT sufficient; the profile
 * shape must also be closed. That is why this gate asserts rejection rather than
 * absence-from-the-shape.
 *
 * ## Derived, never enumerated
 *
 * The rail key set is read from the `Rails` SHAPE. Asserting the two names
 * `coercion`/`safety` literally would repeat the defect ADR-0138 flags in the
 * eight-mirror locator: if `Rails` later gains a third member, the type partition
 * excludes it from profiles by construction while a hardcoded gate silently stops
 * covering it.
 */

import {
    RailsSchema,
    ProfileSchema,
    TreatmentSchema,
    MergeableTreatmentSchema,
} from '../../src/parser/config-schemas.js';

/** The rail key set, READ FROM THE SHAPE — never a literal list. */
function railKeys(): string[] {
    const shape = (RailsSchema as unknown as { shape?: Record<string, unknown> }).shape;
    // A schema wrapped so it has no `shape` is an empty rail set — the non-vacuity clause's to fail, not a
    // throw while the suite is collected.
    return Object.keys(shape ?? {}).sort();
}

/** A minimal valid profile: name only. */
const baseProfile = { name: 'terse' } as const;

describe('QI-002 — rails are unreachable from a profile, by construction', () => {
    it('the rail key set is non-empty (guards against a vacuous gate)', () => {
        expect(railKeys().length).toBeGreaterThan(0);
    });

    it('a bare profile is valid (control — the rejections below mean something)', () => {
        expect(ProfileSchema.safeParse(baseProfile).success).toBe(true);
    });

    // An EMPTY table is refused by jest while the suite is collected, so no clause would run — not even
    // the non-vacuity one above, which exists for exactly the empty case. A placeholder keeps the
    // suite loading, and that clause is then the one that fails.
    describe.each(railKeys().length > 0 ? railKeys() : ['<no rail key>'])('rail key `%s`', (key) => {
        it('is REJECTED inside a profile (not accepted-and-stripped)', () => {
            const result = ProfileSchema.safeParse({ ...baseProfile, [key]: {} });
            expect(result.success).toBe(false);
        });

        it('is absent from the mergeable field set', () => {
            const shape = (MergeableTreatmentSchema as unknown as { shape: Record<string, unknown> }).shape;
            expect(Object.keys(shape)).not.toContain(key);
        });
    });

    it('the treatment root DOES accept rails (the other half of the partition)', () => {
        const withRails = { rails: Object.fromEntries(railKeys().map((k) => [k, {}])) };
        expect(TreatmentSchema.safeParse(withRails).success).toBe(true);
    });

    it('`profiles` and `rails` are the treatment root\'s own keys, not mergeable ones', () => {
        const mergeable = Object.keys(
            (MergeableTreatmentSchema as unknown as { shape: Record<string, unknown> }).shape,
        );
        expect(mergeable).not.toContain('profiles');
        expect(mergeable).not.toContain('rails');
    });

    // The profile is a PARTIAL override of the baseline, field-for-field. That
    // correspondence is what makes `mergeTreatment` total; if the two shapes
    // drift, the merge silently stops carrying a field.
    /**
     * ADR-0141 FR-034 adds `channels` — the profile's membership list. It is NOT a
     * mergeable treatment field (nothing merges it over the baseline), it is the
     * statement of WHERE this profile applies, which is why it extends here and not
     * into `MergeableTreatmentSchema`. Pinned by name so a rail can still never
     * arrive by the same door: this gate's whole job is that the profile shape is
     * the mergeable set plus an ENUMERATED few, never "plus whatever".
     */
    it('a profile is exactly the mergeable field set plus `name` and `channels`', () => {
        const mergeable = Object.keys(
            (MergeableTreatmentSchema as unknown as { shape: Record<string, unknown> }).shape,
        ).sort();
        const profile = Object.keys(
            (ProfileSchema as unknown as { shape: Record<string, unknown> }).shape,
        ).sort();
        expect(profile).toEqual([...mergeable, 'name', 'channels'].sort());
    });
});
