// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The declaration catalog's own half of the owner envelope (T055 ruling B), moved here from
 * data-access's `owner-envelope-is-the-grant-census`.
 *
 * These three clauses read only `DECLARATION_KINDS` and its accessors. In data-access they
 * imported the BUILT package (`dist/`), so a mutant of `src/parser/declaration-kinds.ts` was never
 * seen, and ADR-0018 §8 forbids the relative path from there into this package. Here the source
 * the test judges is imported directly, so the corpus plants.
 *
 * `ContributedNameRepository.reconcile` treats a contributed row that no bundle names as WITHDRAWN
 * and refuses, and `contributedDeclarationRefusals` refuses in a tenant's document any declaration of
 * a contributable kind whose name is in the contributed set. `role` is contributable since a
 * capability contributes the `payments` role, and the owner's role lives in the same table, produced
 * by the platform: a per-tenant, per-plan declaration no bundle can ever name. So the kind admits the
 * `platform` producer beside `capability`, and the contributed rows are selected by producer
 * (`rowsProducedBy`), never by "not the tenant's".
 */

import { DECLARATION_KINDS } from '../../src/parser/declaration-kinds';
import { contributableKinds, holdsProducer, rowsProducedBy } from '../../src/domain/provenance/producer-rule';

describe('the declaration catalog keeps the owner envelope straight (T055 ruling B)', () => {

    it('a row has ONE answer to "whose is this?" — never both its own and a parent\'s', () => {
        // QI-001's child-table reasoning, applied to kinds that are not children: the
        // column landed on `contract.roles` ALONE because `authorization/policies`,
        // `authorization/runtime/policies` and `semantics/labels` are each keyed by the
        // role, so the role's row already answers for them. A kind holding both would be
        // two answers that can disagree, and the reset would consult the wrong one.
        const both = DECLARATION_KINDS
            .filter((k) => k.producerFrom !== undefined && holdsProducer(k))
            .map((k) => k.kind);

        expect(both).toEqual([]);
    });

    it('an inherited producer comes from a parent that actually holds one', () => {
        // Inheriting from a kind with no `producer` column emits a predicate against a
        // column that does not exist — an error raised at wipe time, on the destructive
        // path, for every tenant. `deriveResetOrder` refuses to build such an order; this
        // says the catalog never asks it to.
        const byKind = new Map(DECLARATION_KINDS.map((k) => [k.kind, k]));
        const dangling = DECLARATION_KINDS
            .filter((k) => k.producerFrom !== undefined)
            .filter((k) => {
                const parent = byKind.get(k.producerFrom!.kind);
                return parent === undefined || !holdsProducer(parent);
            })
            .map((k) => k.kind);

        expect(dangling).toEqual([]);
        // Non-vacuity: the clause says nothing if no kind inherits.
        expect(DECLARATION_KINDS.some((k) => k.producerFrom !== undefined)).toBe(true);
    });

    it('a contributable kind the platform also writes selects its contributed rows by producer, never by "not the tenant\'s"', () => {
        // The separation this whole field exists for. `contributableKinds()` is what both the name
        // reconciliation and the import-skip seam range over, and both select the rows through
        // `rowsProducedBy(kind, 'capability')`. A plan-layer row read there would be reported WITHDRAWN for
        // every tenant (no bundle names a per-tenant owner role) and would have its declaration quietly
        // stripped from every document that declares it.
        const planLayer = DECLARATION_KINDS.filter((k) => holdsProducer(k) && k.producers.includes('platform'));
        for (const kind of planLayer) {
            // The platform's rows on a kind no bundle contributes would mark nothing apart.
            expect(contributableKinds()).toContain(kind);
            expect(rowsProducedBy(kind, 'capability')).toEqual({ producer: 'capability' });
        }
        for (const kind of contributableKinds()) expect(rowsProducedBy(kind, 'capability')).toEqual({ producer: 'capability' });
        // A kind asked for rows its CHECK makes impossible is refused, not answered empty.
        expect(() => rowsProducedBy(DECLARATION_KINDS.find((k) => k.kind === 'entity')!, 'platform')).toThrow(/holds no row produced by 'platform'/);
        // Non-vacuity: the owner role is the plan layer, and it is `contract.roles` alone.
        expect(planLayer.map((k) => k.table)).toEqual(['contract.roles']);
        expect(contributableKinds().length).toBeGreaterThan(planLayer.length);
    });
});
