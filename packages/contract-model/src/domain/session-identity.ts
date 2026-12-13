// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A conversation session's identity.
 *
 * `session_key` is CLIENT-CHOSEN and unique only within a tenant — the durable
 * row's PK is (tenant_name, session_key) — so a bare key does not identify a
 * session. Session stores are process-global, so keying their maps by the bare
 * key lets two tenants that both mint "default" share one slot, and every
 * consequence of that is invisible to RLS: these stores derive their database
 * `userContext` from the session they are holding, so a mis-attributed session
 * produces a correctly-scoped write to the WRONG tenant.
 *
 * Every `ISessionStore` implementation keys its storage by this function, so
 * the isolation property is a consequence of the addressing scheme rather than
 * a check each implementation has to remember to perform.
 */
export function sessionIdentity(tenant_name: string, session_key: string): string {
    // NUL is the separator because it cannot occur in either half: PostgreSQL
    // rejects it in any `text` value, so neither a tenant name nor a
    // client-supplied session key can carry one. A printable separator would be
    // ambiguous — with `:`, the identities ('a', 'b:c') and ('a:b', 'c') produce
    // the same string, and `session_key` is a free-form client value.
    return `${tenant_name}\u0000${session_key}`;
}

/**
 * Split an identity back into the parts `sessionIdentity` joined.
 *
 * Throws on anything this module did not produce. The likely mistake is handing
 * it a bare `session_key` — the exact confusion the identity exists to prevent —
 * and slicing on `indexOf`'s `-1` would answer with a tenant one character short
 * of the whole string: plausible-looking, wrong, and silent.
 */
export function parseSessionIdentity(id: string): { tenant_name: string; session_key: string } {
    const separator = id.indexOf('\u0000');
    if (separator < 0) {
        throw new Error(
            'parseSessionIdentity: not a session identity (no separator). '
            + 'A bare session_key does not identify a session.',
        );
    }
    return { tenant_name: id.slice(0, separator), session_key: id.slice(separator + 1) };
}
