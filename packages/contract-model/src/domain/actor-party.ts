// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The acting PARTY — a channel-native identity.
 *
 * Every channel/party token is minted with `user_name: 'anonymous'` and the
 * claims schema enforces it, so `user_name` identifies the entire visitor
 * population and nothing within it. The pseudonym is what identifies a visitor,
 * and it only means something INSIDE the channel that issued it: a credential
 * holder can mint a token bearing an arbitrary `party_ref`, so an unqualified
 * pseudonym is forgeable across channels.
 *
 * The pair therefore travels together or not at all — "both-or-neither",
 * validated onto the token at the REST edge (`credential-claims.ts`). This module is
 * where that invariant becomes a TYPE rather than a convention each reader
 * re-checks.
 *
 * THE THREE SITES THIS HEADER USED TO CALL "PRE-EXISTING DUPLICATES" ARE NOT
 * DUPLICATES — measured, because the claim was inherited and acting on it would have
 * made things worse:
 *
 *   - `runtime-plane-auth/src/domain/auth/credential-claims.ts` is the authoritative
 *     TRANSITION VALIDATOR, inside a Zod `superRefine`. Its contract is to REJECT a
 *     malformed token by adding an issue; this function THROWS. Different contracts,
 *     and the validator is what makes this function's precondition true — it cannot
 *     be expressed in terms of it.
 *   - `runtime-api/src/helpers/pure-handler.ts` spreads each field when present. That
 *     is a per-field COPY, not the both-or-neither decision; it carries whatever
 *     arrived rather than judging it.
 *   - `permission/src/query-permission-service.ts` is the only real candidate, and
 *     collapsing it would be a REGRESSION: on a half-present pair it currently falls
 *     through to the actor's own (anonymous) roles — less privilege, fail-safe —
 *     whereas this function throws, turning an authorization path into a 500. That
 *     site is the "caller that would rather degrade than throw" the paragraph above
 *     anticipates, and it says so at its own site.
 *
 * So there is one derivation of the party, and two neighbours that answer adjacent
 * questions. Left as they are, deliberately.
 */

/**
 * A party identity, complete by construction. There is no way to hold half of one.
 */
export interface ActorParty {
    readonly party_ref: string;
    readonly channel_name: string;
}

/**
 * Derive the acting party from an actor, or `undefined` when there is none.
 *
 * FAILS CLOSED, LOUDLY, on a half-present pair. A partial pair means the token
 * reached here without passing the REST edge validator that makes the invariant true,
 * and the two silent alternatives are both worse than a throw:
 *
 *   - treating `{channel_name}` with no `party_ref` as "no party" discards an
 *     identity that IS present, which is how the originator collapsed to
 *     `user:anonymous` in the first place;
 *   - filling the missing half with a placeholder invents an identity, and this
 *     value is written to append-only evidence and later gates who may read it.
 *
 * A caller that would rather degrade than throw has to say so at its own site,
 * where the trade is visible.
 */
export function actorPartyOf(
    actor: { readonly party_ref?: string; readonly channel_name?: string },
): ActorParty | undefined {
    // EMPTY IS ABSENT, and the four layers must agree on that or the identity is
    // worse than missing. This function once preserved `''` on the reasoning that
    // "`''` is a value, not an absence" — but `ownerIdOf` (`@zarel-ai/core`) treats
    // an empty pseudonym as absent and gives the actor no owner identity, which
    // `canSeeOriginatedRow` refuses. So
    // a row written `('', 'desk')` looked populated at three layers and was refused
    // at the fourth: the visitor is denied its own trace while the evidence appears
    // to name it, which is the hardest possible thing to diagnose. Unreachable from
    // a token (`party_ref` is pinned `/^[0-9a-f]{64}$/`), and agreement across the
    // layers is worth more than preserving a value nothing can produce.
    const party_ref = actor.party_ref === '' ? undefined : actor.party_ref;
    const channel_name = actor.channel_name === '' ? undefined : actor.channel_name;
    if (party_ref === undefined && channel_name === undefined) return undefined;
    if (party_ref === undefined || channel_name === undefined) {
        throw new Error(
            'actorPartyOf: half a party identity '
            + `(party_ref ${party_ref === undefined ? 'absent or empty' : 'present'}, `
            + `channel_name ${channel_name === undefined ? 'absent or empty' : 'present'}). `
            + 'A party identity needs both or neither; a pseudonym is only meaningful '
            + 'inside the channel that issued it.',
        );
    }
    return { party_ref, channel_name };
}
