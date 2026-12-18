// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * `identity:` — how the tenant's people sign in, beyond the password.
 *
 * `upstreams` names the identity providers the tenant's people may sign in through:
 * each an OpenID Connect issuer, by its kind — `google` and `microsoft` are presets whose issuer the
 * platform knows (Microsoft's from the one directory the tenant names; its multi-tenant directories are
 * refused, because any account of any organization would then sign in), `oidc` names its issuer. The
 * declaration names the provider and nothing the tenant registered there: the client, its id and its
 * secret together, is the tenant's registration, one encrypted credential stored through the credential
 * route and bound to the issuer declared when it was written — never written here, so a copy of the
 * contract into another environment carries none (FR-012). `link_by_verified_email` opts the upstream into linking an identity to the one
 * person who holds its verified email in that `users` field, which publish holds to a unique string
 * field. The name `zarel` is the installation's own upstream, configured rather than declared.
 *
 * `recovery.methods` names the kinds of recovery method the tenant OFFERS: a person who verified a
 * method of an offered kind recovers access by a code sent to it. None is the default and none is
 * mandatory; a person with no method recovers through the code an administrator issues. A kind is
 * offered only where an installed transport delivers it, which publish checks: the document names a
 * kind, never a transport, an address or a server.
 *
 * The runtime keeps its own copy of this set, which this package may not import; a parity test
 * holds the two equal, and equal to the database's own check on the kind column.
 */

import { z } from 'zod';
import { uniqueNames } from '../schemas/unique-names.js';
import { FieldNameSchema, SlugSchema } from './common.js';

export const RECOVERY_METHOD_KIND_VALUES = ['email'] as const;
export const RecoveryMethodKindSchema = z.enum(RECOVERY_METHOD_KIND_VALUES);

export const IdentityRecoverySchema = z.object({
    methods: z.array(RecoveryMethodKindSchema).default([])
        .refine((kinds) => new Set(kinds).size === kinds.length, { message: 'a recovery method kind is listed twice' }),
}).strict();

export const IDENTITY_UPSTREAM_KIND_VALUES = ['google', 'microsoft', 'oidc'] as const;

/** The installation's own upstream (Zarel ID): configured, never declared, so no contract may take its name. */
export const RESERVED_UPSTREAM_NAME = 'zarel';

/** Google's issuer: one for every Google account, so the preset names it. */
export const GOOGLE_ISSUER = 'https://accounts.google.com';

/** Microsoft's directories that admit any organization's accounts (or any personal account). */
const MICROSOFT_MULTI_TENANT_DIRECTORIES: ReadonlySet<string> = new Set(['common', 'organizations', 'consumers']);

/**
 * A Microsoft Entra directory (tenant) id, in the one spelling its issuer carries: lower-case. An
 * upper-case GUID names the same directory, and admitting it would make the declaration and the
 * issuer it resolves to two spellings of one thing.
 */
const MICROSOFT_DIRECTORY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const MicrosoftDirectorySchema = z.string().superRefine((directory, ctx) => {
    if (MICROSOFT_MULTI_TENANT_DIRECTORIES.has(directory.toLowerCase())) {
        ctx.addIssue({
            code: 'custom',
            message: `'${directory}' is Microsoft's multi-tenant directory, which signs in accounts of any organization; name your organization's directory id`,
        });
        return;
    }
    if (!MICROSOFT_DIRECTORY_PATTERN.test(directory)) {
        ctx.addIssue({ code: 'custom', message: 'must be a directory id: a lower-case GUID (xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx)' });
    }
});

/**
 * An issuer identifier as OpenID Connect defines one: an https URL with no query and no fragment
 * (Discovery 1.0 §2). No user information either: an issuer is a public origin and path. https in
 * every environment — the sign-in is checked against this exact string, and an upstream reached over
 * plain http could answer anything. What needs DNS (a name that resolves to a private address) is
 * judged where the issuer is reached.
 */
const IssuerSchema = z.string().max(2048).superRefine((issuer, ctx) => {
    let url: URL;
    try {
        url = new URL(issuer);
    } catch {
        ctx.addIssue({ code: 'custom', message: 'must be an https URL' });
        return;
    }
    if (url.protocol !== 'https:') ctx.addIssue({ code: 'custom', message: 'must use https' });
    if (url.search !== '' || url.hash !== '' || issuer.includes('?') || issuer.includes('#')) {
        ctx.addIssue({ code: 'custom', message: 'must have no query and no fragment (an OpenID Connect issuer identifier)' });
    }
    if (url.username !== '' || url.password !== '') ctx.addIssue({ code: 'custom', message: 'must carry no user information' });
});

const UpstreamNameSchema = SlugSchema.refine((name) => name !== RESERVED_UPSTREAM_NAME, {
    message: `'${RESERVED_UPSTREAM_NAME}' is reserved for the installation's own upstream`,
});

const upstreamCommon = {
    name: UpstreamNameSchema,
    // No `label`: the name a sign-in page shows ("Continuar con …") is a word a person reads, so it is the
    // semantic plane's, in each locale's sidecar (`identity.upstreams.<name>.label`), like every other label.
    // A REFERENCE to a `users` field takes the field-name schema; that the field is unique and a
    // string is judged at publish, against the contract the tenant will hold.
    link_by_verified_email: FieldNameSchema.optional(),
};

export const IdentityUpstreamSchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('google'), ...upstreamCommon }).strict(),
    z.object({ kind: z.literal('microsoft'), directory: MicrosoftDirectorySchema, ...upstreamCommon }).strict(),
    z.object({ kind: z.literal('oidc'), issuer: IssuerSchema, ...upstreamCommon }).strict(),
]);

export const IdentitySchema = z.object({
    recovery: IdentityRecoverySchema.optional(),
    upstreams: uniqueNames(z.array(IdentityUpstreamSchema), 'upstream', 'per tenant').optional(),
}).strict();

export type IdentityConfig = z.infer<typeof IdentitySchema>;
export type IdentityUpstream = z.infer<typeof IdentityUpstreamSchema>;
export type IdentityUpstreamKind = (typeof IDENTITY_UPSTREAM_KIND_VALUES)[number];

/**
 * The issuer an upstream's sign-in is checked against, from its kind: THE derivation, so the
 * publish that stores it, and every reader after it, take the same string. The database holds the
 * same rule as a CHECK on `contract."identity/upstreams"`.
 */
export function resolveUpstreamIssuer(upstream: IdentityUpstream): string {
    switch (upstream.kind) {
    case 'google': return GOOGLE_ISSUER;
    case 'microsoft': return `https://login.microsoftonline.com/${upstream.directory}/v2.0`;
    case 'oidc': return upstream.issuer;
    }
}
