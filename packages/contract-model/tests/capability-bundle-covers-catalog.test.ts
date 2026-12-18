// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * T016 — a capability bundle carries exactly the kinds the catalog says are contributed.
 *
 * The bundle's mapped type needs a type to key off, so the kinds a bundle carries are restated as
 * `ContributableKind` (the keys of the type each kind carries). That is a SECOND statement of a fact
 * the declaration-kind catalog owns (`contributableKinds()`: the kinds whose `producers` include
 * `capability`), so it is gated against the catalog rather than trusted: `bundleKinds()` refuses a
 * catalog kind the type cannot carry, and the clause below the other direction.
 *
 * The catalog is the source; this asserts the restatement tracks it in BOTH directions —
 * a kind that becomes contributed without a bundle slot, and a bundle slot for a kind
 * nothing contributes, are each a failure.
 */

import { DECLARATION_KINDS } from '../src/parser/declaration-kinds';
import { contributableKinds } from '../src/domain/provenance/producer-rule';
import {
    bundleDeclarationNames,
    bundleKinds,
    type CapabilityBundle,
    type ContributableKind,
} from '../src/domain/types/capability-bundle';

/** Every kind the bundle type carries, exhaustive over `ContributableKind` by the mapped type. */
const TYPED: { readonly [K in ContributableKind]: true } = { channel: true, entity: true, role: true };

describe('capability bundle ↔ declaration-kind catalog (T016)', () => {
    it('the bundle carries exactly the kinds the catalog marks contributed', () => {
        expect(Object.keys(TYPED).sort()).toEqual(
            contributableKinds().map((k) => k.kind).sort(),
        );
        expect([...bundleKinds()].sort()).toEqual(Object.keys(TYPED).sort());
    });

    it('every kind contributed TODAY is `layered-table` — adding one without FK pressure is a deliberate act', () => {
        // NOT a law, and it used to read as one. This asserted "a bundle kind must
        // materialize a row" on the authority of ADR-0141 D3 — but D3 says only that
        // FK pressure ⇒ a contributed declaration MUST have a row. It does not say the
        // converse, and reading it that way turned a consequence into a prohibition.
        //
        // What this clause actually holds is a MEASURED state: every kind any capability
        // contributes today has FK dependents, so every contributed declaration has a row
        // to be the target of. The maintainer ruled (2026-08-05) that a capability SHOULD
        // be able to contribute a kind with no FK pressure — resolved at assembly per D4
        // rather than stored — but only once one actually needs to, because nothing ships
        // that wants it: the sole bundle (`channels-capability`) contributes `entity` and
        // `channel` and nothing else.
        //
        // So this is a TRIPWIRE, not a wall. Making a `resolved` kind contributable
        // turns it red, and that redness is the point: it forces
        // whoever does it to first split "a bundle NAMES this" from "a stub row must be
        // materialized", which `ContributedNameRepository.KIND_TABLE` and
        // `contributedDeclarationRefusals` currently fuse — both would reach for a
        // `producer` column that a `resolved` kind's table does not have. Deleting this
        // clause to make a new kind pass would ship exactly that failure.
        for (const kind of bundleKinds()) {
            const entry = DECLARATION_KINDS.find((k) => k.kind === kind);
            expect(entry?.storage).toBe('layered-table');
        }
    });

    it('declaration names are collected across every kind, not just the first', () => {
        const bundle: CapabilityBundle = {
            name: 'channels',
            version: '0.1.0',
            declarations: {
                channel: [{ name: 'desk' }, { name: 'cli' }] as never,
                entity: [{ name: 'channel_identities' }] as never,
            },
        };

        const names = bundleDeclarationNames(bundle);
        expect(names.get('channel')).toEqual(['desk', 'cli']);
        expect(names.get('entity')).toEqual(['channel_identities']);
        // A kind a bundle does not contribute is ABSENT, not an empty array: "contributes
        // nothing of this kind" and "contributes an empty set" are the same fact, and two
        // encodings of one fact is what a collision check would then have to handle twice.
        expect([...names.keys()].sort()).toEqual(['channel', 'entity']);
    });

    it('a bundle contributing nothing yields an empty name set rather than throwing', () => {
        const empty: CapabilityBundle = { name: 'none', version: '0.0.0', declarations: {} };
        expect(bundleDeclarationNames(empty).size).toBe(0);
    });
});
