// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * ══ THE PUBLISH CHECK READS A `TenantContract` THROUGH AN ALL-OPTIONAL SHAPE ══════════
 *
 * `effectiveContractRefusals` (`contract-service`) hands the composed `TenantContract` straight
 * to `composedToolEmissions`, whose parameter is `ContractShape`. Its own comment states the
 * assumption: a `TenantContract` satisfies its `ContractShape` structurally, which is why no
 * conversion step stands between the composed contract and the emissions.
 *
 * EVERY MEMBER OF `ContractShape` IS OPTIONAL, and that is what makes the assumption dangerous
 * rather than merely load-bearing. If `TenantContract` ever renames or restructures `entities` or
 * `authorization` — an `entity_catalog` key, field transitions moving off `fields[]` —
 * `composedToolEmissions` reads `undefined ?? []` and returns NO emissions. TypeScript reports
 * nothing, because the object still structurally satisfies an interface with no required member.
 *
 * The consequence is not a wrong answer, it is a silent no-op ON A PATH WHERE THE DOCUMENT CHECK
 * IS ALREADY DEFERRED: the publish would be checked by neither end, which is the one outcome
 * the design says must not be producible.
 *
 * ══ WHY HERE AND NOT IN THE ADAPTER'S PACKAGE ═══════════════════════════════════════════════
 *
 * `TenantContract`, `ContractShape` and `composedToolEmissions` are all declared in THIS package.
 * The drift this guards against is between two of its own types, so a guard living in
 * `contract-api` would be asserting a property of a package it merely consumes — and would not
 * fire for the other callers this rule already has.
 *
 * ══ BOTH HALVES, BECAUSE EITHER ALONE PASSES THROUGH THE DRIFT ══════════════════════════════
 *
 * THE TYPE CLAUSE IS ONLY LOAD-BEARING BECAUSE THIS FILE IS IN `tsconfig.assertions.json`, and
 * that is not a detail. Jest transpiles without checking: with the clause reading
 * `TenantContract['entity_catalog_DOES_NOT_EXIST']` the suite still reported 2 passed. Measured
 * here, and it is the same trap that config was created for. Listed there, the same mutation is
 * `error TS2339`.
 *
 * The TYPE clause fails to compile if a member is renamed or retyped. The BEHAVIOURAL clause
 * fails if the members survive but stop producing emissions — a restructure that keeps the names.
 * A rename that the type clause catches would also break the behavioural literal; a restructure
 * that keeps the names would pass the type clause and fail the behavioural one. Neither is
 * redundant.
 */

import type { TenantContract } from '../../src/domain/types/tenant-contract';
import { composedToolEmissions } from '../../src/schemas/mcp-tool-names';

describe('`TenantContract` still carries what the tool-name rule reads', () => {
    it('TYPE: the members `composedToolEmissions` reads exist on `TenantContract`', () => {
        // These aliases are the assertion. A renamed or removed member makes them fail to
        // COMPILE — which is the point: the failure has to arrive before the silent `[]` can.
        type Entities = NonNullable<TenantContract['entities']>;
        type Authorization = NonNullable<TenantContract['authorization']>;
        type OneEntity = Entities[number];
        type EntityName = OneEntity['name'];
        type EntityFields = NonNullable<OneEntity['fields']>;

        const name: EntityName = 'aa';
        const fields: EntityFields = [] as unknown as EntityFields;
        const authorization: Authorization = [] as unknown as Authorization;

        expect(name).toBe('aa');
        expect(Array.isArray(fields)).toBe(true);
        expect(Array.isArray(authorization)).toBe(true);
    });

    it('BEHAVIOUR: a `TenantContract`-typed value still emits the record tool name', () => {
        // Typed as `TenantContract`, NOT as `ContractShape`. Read through `ContractShape` this
        // clause would keep passing across exactly the drift it exists to catch.
        const composed = {
            entities: [{ name: 'orders', fields: [] }],
            authorization: [{ grants: [{ on: 'records/orders', actions: [{ list: { fields: { kind: 'all' } } }] }] }],
        } as unknown as TenantContract;

        const emissions = composedToolEmissions(composed as never);

        // Non-vacuity is the whole clause: `[]` is precisely the silent failure.
        expect(emissions.length).toBeGreaterThan(0);
        expect(emissions.map((e) => e.name)).toContain('list_orders');
    });
});
