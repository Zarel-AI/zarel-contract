// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A capability may RESERVE the writes of an entity it contributes to the roles it grants them to.
 *
 * A contributed entity's declaration is the bundle's, so the write grants it carries are the product's:
 * `payments-capability` grants `create` and `update` on its ledger to the `payments` role it contributes,
 * and nobody holds that role (`assertContributedRolesAreHeldByNoOne`). Those grants ARE the reservation:
 * an entity a bundle grants no write on (`channel_identities`, which the tenant verifies through a
 * transition it grants itself) reserves nothing, and a tenant writes it as it writes its own. An entity
 * whose bundle grants a write is written by those roles alone:
 *
 *  - a publish refuses a tenant's grant of anything but `read` and `list` on it, to any role, so a
 *    clerk cannot be handed `update` on a ledger and set a payment `succeeded`; READ stays the tenant's
 *    to grant;
 *  - the write floor refuses a write of it by an actor holding none of those roles, whatever the grants
 *    say, so a grant that reached the database some other way still writes nothing.
 *
 * One derivation, read by both: {@link reservedWritersOf}. The tenant layer's own entities are never
 * `is_system`, so it reserves nothing of theirs.
 */
import { iterateGrants, RECORD_WRITE_ACTIONS, type AuthorizationConfig } from '../domain/types/authorization.js';
import { PSEUDO_ROLE_NAMES } from './reserved-roles.js';

/** `owner` and `public` are the resolver's: a bundle's grant to one opens a write to everybody it names, and reserves nothing. */
const PSEUDO_ROLES: ReadonlySet<string> = new Set(PSEUDO_ROLE_NAMES);

/** What a tenant may grant on a reserved entity: a read. `sync` and `assign_owner` write as surely as `update`. */
const READ_ACTIONS: ReadonlySet<string> = new Set(['read', 'list']);

/** What the derivation reads of a declaration: whose it is, and the grants its declaration carries. */
export interface ReservableEntity {
    readonly is_system?: boolean | undefined;
    readonly policies?: ReadonlyArray<{ readonly role: string; readonly action: string }> | undefined;
}

/**
 * The roles a contributed entity's writes are reserved to, or `undefined` when they are not reserved.
 *
 * `undefined` for a tenant's own entity, and for a contributed one whose declaration grants no write to a
 * role: a write it grants a pseudo-role is open to whoever that pseudo-role names, so it reserves nothing.
 */
export function reservedWritersOf(entity: ReservableEntity): ReadonlySet<string> | undefined {
    if (entity.is_system !== true) return undefined;
    const writers = new Set((entity.policies ?? [])
        .filter((policy) => RECORD_WRITE_ACTIONS.has(policy.action) && !PSEUDO_ROLES.has(policy.role))
        .map((policy) => policy.role));
    return writers.size > 0 ? writers : undefined;
}

export interface ReservedWriteShape {
    readonly entities: ReadonlyArray<ReservableEntity & { readonly name: string }>;
    readonly authorization?: AuthorizationConfig | undefined;
}

/**
 * Every tenant grant that writes an entity whose writes a capability reserves, refused — to any role, the
 * reserving one included. The capability's own grants are its declaration's, never a row of the tenant's
 * `authorization`, so a tenant write grant can only add a write the capability did not grant (`delete` to
 * `payments`, which the bundle withholds) or hand one to a role it did not name.
 */
export function reservedWriteViolations(contract: ReservedWriteShape): string[] {
    const reserved = new Map<string, ReadonlySet<string>>();
    for (const entity of contract.entities) {
        const writers = reservedWritersOf(entity);
        if (writers !== undefined) reserved.set(entity.name, writers);
    }
    if (reserved.size === 0) return [];
    const errors: string[] = [];
    for (const grant of iterateGrants(contract.authorization ?? [])) {
        if (grant.kind !== 'records' || READ_ACTIONS.has(grant.action)) continue;
        const writers = reserved.get(grant.name);
        if (writers === undefined) continue;
        errors.push(`Role '${grant.role}' holds '${grant.action}' on 'records/${grant.name}', an entity a capability contributes whose writes it reserves to ${[...writers].map((w) => `'${w}'`).join(', ')}: a tenant may grant it read and list, nothing else.`);
    }
    return errors;
}
