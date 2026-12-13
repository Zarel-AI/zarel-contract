// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * QI-004 / FR-013 (spec 20260724-180120) — the grammar exposes no way to ask
 * whether a human has already confirmed.
 *
 * A `confirm` guard fires on a condition about the WRITE — amounts, states,
 * fields. It must not be able to fire on a condition about its own CONSENT.
 * An expression like `isConfirmedByHuman == false` would let a contract branch
 * on the gate's answer, and that is circular in the worst direction: the guard
 * that decides whether to ask a human would be reading whether a human was
 * asked. The obvious authoring of it —
 *
 *     expression: not isConfirmedByHuman        # "pause unless already confirmed"
 *
 * — reads like a natural idempotence guard and is in fact a self-satisfying
 * gate: once consent exists the condition stops firing, so re-running the write
 * on a NEW consent-free attempt is indistinguishable from a confirmed one to
 * anything downstream. Consent is decided in exactly one place
 * (`ConfirmationGate`, verified by its own QI-001 fitness test) and recorded in
 * exactly one place (the signed `gatekeeper_events` stream). The grammar is not
 * a second reader of it.
 *
 * This gate asserts over the REAL exported profiles rather than grepping for a
 * name, so a differently-spelled consent probe is caught by the same rule: the
 * closed root sets are enumerated and must contain nothing consent-shaped, and
 * the reserved bases every site shares are pinned to their known values.
 *
 * Scope note: `type-scope` sites (`computed`, `checks`) resolve roots against
 * the ENTITY'S OWN FIELD NAMES. A tenant may legitimately have a field called
 * `confirmed_by` — that is domain data the tenant persists and controls, not a
 * runtime probe of the gate, and gating on it is exactly what a guard is for.
 * The prohibition is on the GRAMMAR offering consent state, not on a tenant
 * modelling an approval field.
 */

import {
    EXPRESSION_SITES,
    OWN_FIELDS,
    PERSISTED_BASE,
    profileFor,
    profileForCheck,
    type RootProfile,
} from '../../src/index.js';

/**
 * Anything that would name the gate's own answer. Deliberately broad — the point
 * is that no consent vocabulary reaches the grammar under ANY spelling, so a new
 * root has to be either clearly unrelated or a deliberate decision to defeat this.
 */
const CONSENT_SHAPED = /confirm|consent|approv|token|human|hitl|acknowled/i;

/** The bare + named identifiers a closed profile makes resolvable. */
function closedRootNames(roots: RootProfile): string[] {
    if (roots.kind !== 'closed') return [];
    return [...(roots.bare ?? []), ...(roots.namedBases ?? [])];
}

describe('QI-004 — no consent state is resolvable in the grammar (FR-013)', () => {
    it('no expression site admits a consent-shaped root', () => {
        const offenders: string[] = [];
        for (const site of EXPRESSION_SITES) {
            for (const name of closedRootNames(profileFor(site).roots)) {
                if (CONSENT_SHAPED.test(name)) offenders.push(`${site}: ${name}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    it('the checks profile admits none either — on any verb combination', () => {
        // `profileForCheck` widens the root set for non-create checks (adding
        // `persisted`), which is the one place a confirm guard's vocabulary differs
        // from a deny guard's. Both arms are checked so the widening cannot be the
        // hole.
        const offenders: string[] = [];
        for (const on of [['create'], ['update'], ['delete'], ['create', 'update'], ['update', 'delete']]) {
            for (const name of closedRootNames(profileForCheck(on).roots)) {
                if (CONSENT_SHAPED.test(name)) offenders.push(`on=[${on.join(',')}]: ${name}`);
            }
        }
        expect(offenders).toEqual([]);
    });

    it('the reserved bases are exactly the two known ones — record data, never gate state', () => {
        // Pinned by VALUE, so adding a third reserved base is a deliberate edit here
        // rather than something that rides in on an unrelated change.
        expect([OWN_FIELDS, PERSISTED_BASE].sort()).toEqual(['own-fields', 'persisted']);
        expect(CONSENT_SHAPED.test(OWN_FIELDS)).toBe(false);
        expect(CONSENT_SHAPED.test(PERSISTED_BASE)).toBe(false);
    });

    it('every site has a profile — a site with none would default permissive', () => {
        // The module-load check in scope-profile.ts already throws on a missing
        // profile; this states the dependency so the census cannot silently shrink.
        for (const site of EXPRESSION_SITES) {
            expect(profileFor(site)).toBeDefined();
            expect(profileFor(site).roots).toBeDefined();
        }
        expect(EXPRESSION_SITES.length).toBeGreaterThanOrEqual(5);
    });
});
