// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The declaration names the installed capabilities contribute to every tenant: the roles and
 * the entities no tenant document declares and every composed contract holds.
 *
 * A document is judged without the composition, so a name it uses that only a capability declares
 * — a grant's `role: payments`, a reference to a contributed entity — resolves into
 * nothing. The offline validator cannot import the installed set (it is private and the validator
 * is published), so it is HANDED these names; the passes that resolve a role or an entity name add
 * them to what they resolve into. Publish composes the bundles itself and passes none.
 */
export interface ContributedNameSet {
    readonly roles: readonly string[];
    readonly entities: readonly string[];
}

export const NO_CONTRIBUTED_NAMES: ContributedNameSet = Object.freeze({ roles: [], entities: [] });
