// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The one identity a record owner, a session owner and a consent binding are compared on.
 *
 * An actor is either a NAMED principal (its `user_name` is the identity) or a channel PARTY:
 * an anonymous token carrying a channel and that channel's pseudonym for one visitor. Every
 * party token carries the same `user_name`, `anonymous`, so a comparison on `user_name`
 * alone collapses every visitor of every channel onto one owner. {@link ownerIdOf} is the
 * derivation that tells them apart, and {@link isRecordOwner} the only comparison.
 *
 * The encoding:
 *  - a named principal owns as its `user_name`, unchanged — the same string its role
 *    assignments, its `users` record's owner and every audit column already use, which for a person
 *    is `person.<identity_key>` (ADR-0153 Amendment 15);
 *  - a party owns as `party:<channel>:<pseudonym>`. A token `user_name` cannot contain `:`
 *    and a `users` record cannot be named in this namespace, so no principal can take a
 *    party's identity, and the pair is channel-qualified because a pseudonym only means
 *    something inside the channel that issued it;
 *  - the unqualified `anonymous` has NO identity. It is the whole visitor population on one
 *    string, so it owns nothing and matches nothing.
 *
 * The result is branded so an owner cannot be spelled from a bare `user_name`: the compiler
 * refuses every comparison that did not derive its operand here.
 */

import type { Brand } from './branded.js';

export type OwnerId = Brand<string, 'OwnerId'>;

/** The `user_name` every party token carries. It identifies nobody. */
export const RESERVED_ANONYMOUS_NAME = 'anonymous';

/** The namespace of party owners. No principal name may begin with it. */
export const PARTY_OWNER_PREFIX = 'party:';

/**
 * A canonical party owner: a channel slug (the `contract.channels` name form, at most 64)
 * and a 64-hex pseudonym (the token claim form). The database holds `runtime.records`
 * to the same pattern, so a stored party owner is always one this module can produce.
 */
export const PARTY_OWNER_ID_PATTERN = /^party:[a-z][a-z0-9-]{0,63}:[0-9a-f]{64}$/;

/** What every person's identity begins with: `person.<identity key>` (ADR-0153 Amendment 6). */
export const PERSON_IDENTITY_PREFIX = 'person.';

/** The platform's own entity of a person. */
export const USERS_ENTITY = 'users';

/** The field of a `users` record that is the person's name. */
export const PERSON_NAME_FIELD = 'name';

/** Whether a field is a person's name: no `personal` value, and kept nowhere an erasure cannot reach (ADR-0153 Amendment 14). */
export function isPersonNameField(entityName: string, fieldName: string): boolean {
    return entityName === USERS_ENTITY && fieldName === PERSON_NAME_FIELD;
}

/**
 * A person's identity anywhere in a text, serialized JSON included. The reference is `mintSubjectKeyReference`'s 22
 * characters, and the character on either side keeps a longer word out, except the letter a JSON escape ends in.
 * Other text can have this spelling (`person.emergency_contact_name`), so a match is a candidate: only a person's
 * record makes it an identity (`PersonDirectory.namesOf`). Between two colons it is a member of a key, a derived
 * session key's `{tenant}:{user}:{channel}`, which a client reads a session by, so it never matches there: naming it
 * would hand that client a key nothing can find (ADR-0153 Amendment 12).
 */
export const PERSON_IDENTITY_IN_TEXT = /(?<=^|[^A-Za-z0-9_.-]|\\[bfnrt]|\\u[0-9a-fA-F]{4})(?!(?<=:)person\.[A-Za-z0-9_-]{22}:)person\.([A-Za-z0-9_-]{22})(?![A-Za-z0-9_-])/g;

/**
 * A person's identity anywhere in a text, a key's member included: what a text HOLDS of a person, where
 * {@link PERSON_IDENTITY_IN_TEXT} is what can be named in place.
 */
export const PERSON_IDENTITY_HELD_IN_TEXT = /(?<=^|[^A-Za-z0-9_.-]|\\[bfnrt]|\\u[0-9a-fA-F]{4})person\.[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/g;

/** Whether `text` is, whole, what a person's identity is spelled as. */
export function isPersonIdentity(text: string): boolean {
    return /^person\.[A-Za-z0-9_-]{22}$/.test(text);
}

/** A channel slug as a party carries it (the `contract.channels` name form, at most 64). */
export const CHANNEL_NAME_PATTERN = /^[a-z][a-z0-9-]{0,63}$/;
/** A party pseudonym as the token claim carries it: 64 lowercase hex. */
export const PARTY_REF_PATTERN = /^[0-9a-f]{64}$/;

/** The identity fields an actor (a token, a `UserContext`) or a stored row carries. */
export interface OwnerIdentitySource {
    readonly user_name: string;
    readonly party_ref?: string | null;
    readonly channel_name?: string | null;
}

function present(value: string | null | undefined): string | null {
    return value === undefined || value === null || value === '' ? null : value;
}

/** True when `name` is in the namespace reserved for party owners (compared without case). */
export function isPartyOwnerName(name: string): boolean {
    return name.toLowerCase().startsWith(PARTY_OWNER_PREFIX);
}

/**
 * Who `actor` is, as an owner — or `null` when it identifies nobody.
 *
 * `null` for: the unqualified `anonymous`; a HALF party (a pseudonym with no channel, which
 * any channel could forge); a pair that is not in canonical form; a blank name; and a name
 * inside the party namespace, which no token can carry. A channel with no pseudonym is not a
 * party: a named actor with a stray `channel_name` is still itself.
 */
export function ownerIdOf(actor: OwnerIdentitySource): OwnerId | null {
    const party = present(actor.party_ref);
    if (party !== null) {
        const channel = present(actor.channel_name);
        if (channel === null || !CHANNEL_NAME_PATTERN.test(channel) || !PARTY_REF_PATTERN.test(party)) {
            return null;
        }
        return `${PARTY_OWNER_PREFIX}${channel}:${party}` as OwnerId;
    }
    // A PRINCIPAL is never in the party namespace — no token `user_name` can hold a `:` — so a
    // name spelled like a party identifies nobody here, even a canonical one. (`parseOwnerId`
    // admits it: that reads an owner someone STATED, which may legitimately be a party.)
    if (isPartyOwnerName(actor.user_name)) return null;
    return parseOwnerId(actor.user_name);
}

/**
 * An owner STATED as text — an explicit `owner_name` on a write, an import row, a stored
 * column — read as an identity, or `null` when it cannot own: blank, the unqualified
 * `anonymous` (in any case), or a party-namespace value that is not canonical.
 */
export function parseOwnerId(value: string): OwnerId | null {
    if (value.trim().length === 0) return null;
    if (value.toLowerCase() === RESERVED_ANONYMOUS_NAME) return null;
    if (isPartyOwnerName(value)) {
        return PARTY_OWNER_ID_PATTERN.test(value) ? (value as OwnerId) : null;
    }
    return value as OwnerId;
}

/**
 * Does `owner` own `record`? `null` owns nothing, so the unqualified `anonymous` can never
 * establish ownership of a row — not even of a row a defect let it own.
 *
 * The record parameter accepts an untyped `owner_name` so both typed records and
 * loosely-typed snapshot rows can call it without casts.
 */
export function isRecordOwner(
    record: { readonly owner_name?: unknown },
    owner: OwnerId | null,
): boolean {
    return owner !== null && typeof record.owner_name === 'string' && record.owner_name === owner;
}

/**
 * An owner-only read, as a DATA filter. `nobody` is explicit rather than an absent filter:
 * an absent owner filter means "every owner", so an identity that failed to derive must
 * narrow the read to nothing, never widen it to everything.
 */
export type OwnerFilter =
    | { readonly kind: 'owned_by'; readonly owner: OwnerId }
    | { readonly kind: 'nobody' };

/** The owner-only filter for `actor`: its own rows, or none when it identifies nobody. */
export function ownerFilterOf(actor: OwnerIdentitySource): OwnerFilter {
    const owner = ownerIdOf(actor);
    return owner === null ? { kind: 'nobody' } : { kind: 'owned_by', owner };
}
