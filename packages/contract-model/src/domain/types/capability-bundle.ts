// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Capability bundle — what a capability contributes.
 *
 * A capability ships its declarations as pure data, versioned with the code that implements
 * it, and the composition seam merges them into the `TenantContract` every projection reads
 * from.
 *
 * ## Why the type lives HERE and not in the capability's own package
 *
 * It was first placed in the channel port package, because that package is
 * dependency-pure and was "the model". Two measurements moved it:
 *
 * 1. **Purity would have forced a mirror.** `channel-port-is-pure` forbids importing
 *    anything internal, so a bundle declared there could not use the contract's own
 *    declaration types — it would have to restate them, and a hand-mirrored schema is
 *    the exact duplication bundles exist to remove. Declared here, a bundle carries
 *    `ContractEntity` and `ContractChannel` themselves.
 * 2. **The channel port holds wire DTOs** — the shapes a gateway author implements
 *    against. A capability bundle is internal platform data that nobody implements
 *    against, so it was never that package's kind of thing.
 *
 * Declaring it in the package that owns the declaration vocabulary also means **one
 * definition, not two structurally-matching ones**: Layer 2's port (`tenant-context`)
 * and every capability import the same type from Layer 1, so there is no shape to keep
 * in agreement and no drift to catch at the composition root.
 *
 * ## The declaration types are the ones the seam already speaks
 *
 * `TenantContract.entities` is `ReadonlyArray<ContractEntity>`,
 * `TenantContract.channels` is `ReadonlyArray<ContractChannel>` and `TenantContract.roles`
 * is `ReadonlyArray<RoleRecord>`. A bundle carrying
 * exactly those composes by **concatenation into the same shape** — no conversion
 * step, and therefore no place for a conversion to be wrong.
 */

import type { RoleRecord } from './permission.js';
import type { ContractChannel, ContractEntity } from './tenant-contract.js';

/**
 * The declaration kinds a bundle may carry.
 *
 * This is the declaration-kind catalog's `contributed` census, restated as a value so
 * the mapped type below can key off it. It is NOT a second source: the catalog is,
 * and `capability-bundle-covers-catalog.test.ts` asserts the two agree — the same
 * consistency shape `systemDiscriminatedTables()` is held to.
 *
 * Kept as a `const` tuple rather than a bare union because a union has no runtime
 * value to compare against the catalog, which is how `systemDiscriminatedTables()`
 * spent its first version claiming a gate that did not exist.
 */
export const CONTRIBUTABLE_KINDS = ['channel', 'entity', 'role'] as const;

export type ContributableKind = (typeof CONTRIBUTABLE_KINDS)[number];

/**
 * The declaration type each contributable kind carries.
 *
 * Adding a kind to `CONTRIBUTABLE_KINDS` without an entry here **fails to compile**:
 * the mapped type below indexes this record by every member, so a missing one has no
 * type to resolve to. That is the same "make it inexpressible rather than assert it"
 * move `ownsSecrets` uses on the storage class — the catalog and the bundle cannot
 * disagree about which kinds exist and stay buildable.
 */
interface ContributedDeclarationOf {
    readonly channel: ContractChannel;
    readonly entity: ContractEntity;
    /**
     * `TenantContract.roles`' own type, so a contributed role composes by concatenation as an
     * entity does. A role a capability contributes is held by no person (the assignment
     * door and a trigger refuse it): the runtime acts as it, never through an assignment.
     */
    readonly role: RoleRecord;
}

/**
 * Contributed declarations, keyed by declaration kind.
 *
 * Every kind is OPTIONAL: a capability contributes what it has, and the channels
 * bundle contributing both kinds while a future one contributes neither of them is
 * ordinary, not a special case.
 */
export type CapabilityDeclarations = {
    readonly [K in ContributableKind]?: ReadonlyArray<ContributedDeclarationOf[K]>;
};

export interface CapabilityBundle {
    /** Stable identifier, e.g. `'channels'`. Two capabilities may not share one. */
    readonly name: string;
    /**
     * Moves with the code that implements the capability.
     *
     * A capability cannot be half-deployed with code at one version and declarations
     * at another, which is the property that makes "no per-tenant delivery" safe: the
     * declarations a running binary composes are always the ones it was built with.
     */
    readonly version: string;
    readonly declarations: CapabilityDeclarations;
}

/**
 * Every declaration NAME a bundle contributes, across all kinds.
 *
 * The name set is what materialization reconciles and what a
 * cross-capability collision is detected on, so it is derived in one
 * place rather than by each caller walking the kinds itself — a caller that forgot a
 * kind would silently under-report a collision.
 */
export function bundleDeclarationNames(bundle: CapabilityBundle): ReadonlyMap<ContributableKind, readonly string[]> {
    const byKind = new Map<ContributableKind, readonly string[]>();
    for (const kind of CONTRIBUTABLE_KINDS) {
        const declared = bundle.declarations[kind];
        if (declared !== undefined) byKind.set(kind, declared.map((d) => d.name));
    }
    return byKind;
}

/**
 * The composition operation set — the constant a gate closes the set against.
 *
 * **One operation.** The model started with three (contribute / override / suppress);
 * override was retired (ownership is whole per declaration, and sub-declaration ownership
 * is not even representable: an entity's checks are rows keyed by the entity, with no owner
 * of their own, and the entity row carries one owner) and a second pass retired suppression (*"si lo
 * restringimos por permisos de roles no necesitamos nada de maquinaria nueva"*: a
 * contributed declaration is turned off through authorization, so suppression would be a
 * second way to say what authorization says).
 *
 * Declared as a constant rather than left implicit because that gate must close the
 * set against SOMETHING. A gate that reads the merge and concludes "it only unions" is
 * asserting the implementation against itself; this is the stated intent it is measured
 * against, and changing it is a deliberate act with a diff.
 *
 * **No ceiling operation, and that is not an omission.** The ceiling was specified as a bound
 * on `override`; with override retired the maintainer ruled that NO declaration kind is
 * ceiling-bearing — `resource_limits` (plan-imposed) and `quotas` (tenant-authored) are
 * independent mechanisms validated at another level and another moment, neither
 * contributed. A ceiling built as its own operation would pass a naive set test while
 * breaking the invariant, which is why the gate asserts its absence rather than trusting it.
 */
export const COMPOSITION_OPERATIONS = ['contribute'] as const;
