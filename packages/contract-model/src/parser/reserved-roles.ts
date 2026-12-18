// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Reserved role names — the single source of truth for the role-name vocabulary,
 * shared by the policy-role regexes (this file feeds both the contract-section
 * and entity policy schemas, which previously duplicated the pattern) and the
 * pseudo-role membership checks across the codebase.
 *
 * The "who" axis is just TWO orthogonal pseudo-roles
 * — `public` ("any principal, including the always-present anonymous session" →
 * read/use) and `owner` ("the principal's own rows" → read/update/delete AND
 * create-your-own, i.e. registration). The misnamed `self` pseudo-role is
 * RETIRED entirely (its sole real use, self-registration, is now `owner:create`).
 *
 * These two pseudo-roles are the ONLY names with reserved meaning. Every other
 * role name — including `system` (an ordinary role some tenants, e.g. `accounts`,
 * declare for their provisioning identity) — is just a tenant-declared slug with
 * no special handling here.
 */

import { z } from 'zod';

import { SlugSchema, SLUG_PATTERN, SLUG_MAX_LENGTH } from './common.js';

/**
 * Pseudo-roles: matched/injected by the resolver, never declared as a tenant
 * role, never assignable. These are the only role names with reserved meaning,
 * and the single drift-proof source the policy-role pattern + message derive from.
 */
export const PSEUDO_ROLE_NAMES = ['owner', 'public'] as const;

export type PseudoRoleName = (typeof PSEUDO_ROLE_NAMES)[number];

/**
 * Role names a TENANT may not declare: roles the platform's role predicate counts by derivation, never
 * a row of `contract.roles`. `platform_source_reader` is the one the platform's source principal
 * holds in every tenant (`SOURCE_READER_ROLE` in `@zarel-ai/auth-contracts`, which a test holds to this
 * list — `contract` sits below it and cannot import it). Declared by a tenant, it would hand every
 * person who holds it the source principal's full contract and record read. `platform_parent_lender` is
 * the one the parent principal holds in every tenant another created (`PARENT_LENDER_ROLE`, FR-007);
 * declared by a tenant and granted, it would hand its holders what the tenant's parent may do there.
 */
export const BUILT_IN_ROLE_NAMES = ['platform_source_reader', 'platform_parent_lender'] as const;

/** `true` when `role` is a reserved pseudo-role (`owner` | `public`). */
export function isPseudoRole(role: string): role is PseudoRoleName {
    return (PSEUDO_ROLE_NAMES as readonly string[]).includes(role);
}

/**
 * A principal's role names as authorization sees them: the granted role names
 * plus the implicit `public` pseudo-role (every principal carries it).
 *
 * A plain alias, not a branded type. The `public` guarantee comes from
 * `permissionService.getUserRoles` being the SINGLE resolver that adds it (there
 * is no other way to obtain a principal's roles), so it cannot be forgotten —
 * by construction, not by a type.
 */
export type UserRoles = readonly string[];

/**
 * `^[a-z][a-z0-9_]*$` (any snake_case slug). The pseudo-role names are themselves
 * valid slugs, so this branch already accepts them; they are spelled out
 * explicitly only so the pattern documents the reserved vocabulary as a closed
 * set, derived from the same single source as the error message.
 */
export const ROLE_NAME_PATTERN = new RegExp(
    // `SLUG_PATTERN`, not a copy of it. This once read `^[a-z][a-z0-9_]*$` as a literal,
    // which is a fourth spelling of the class two lines below a comment calling this "the same
    // single source". A role name that is a slug has to MOVE when the slug does, or the three
    // schemas built on this (`authorization-schemas`, `config-schemas`, `entity-schemas`) go on
    // enforcing the old class while the published document states the new one.
    `${SLUG_PATTERN}|${PSEUDO_ROLE_NAMES.map((name) => `^${name}$`).join('|')}`,
);

export const ROLE_NAME_MESSAGE = `Must be a valid snake_case slug, or one of ${PSEUDO_ROLE_NAMES.map(
    (name) => `"${name}"`,
).join(', ')}`;

/**
 * The DECLARED-role name vocabulary: what `roles[].name` may be, and therefore
 * what any REFERENCE to a declared role may be.
 *
 * Distinct from {@link ROLE_NAME_PATTERN} above, which is the POLICY-role
 * vocabulary — that one additionally admits the pseudo-roles `owner`/`public`,
 * which are matched by the resolver and can never be declared or referenced as
 * tenant roles.
 *
 * It exists as a NAMED export, and both sides import it, so that "a ceiling
 * entry accepts exactly what a role name accepts" is a property of the object
 * graph rather than of two regexes that happen to agree. They did not agree:
 * `channels[].ceiling[]` was a kebab-case slug while a role name is snake_case,
 * so no realistic role (`claims_processor`, `admin_user`) could appear in any
 * channel's elevation ceiling. Mirrored by the `contract.role_name` DOMAIN that
 * types `contract.roles.name` and — through `contract.role_name_list` — every
 * element of `contract."channels".ceiling` in the database schema, so no writer
 * of any of the three surfaces can re-fork the vocabulary.
 */
export const RoleNameSchema = SlugSchema;

/**
 * The POLICY-role vocabulary as a SCHEMA, bounded — `ROLE_NAME_PATTERN` states the character
 * class and no length, and every column that stores a policy role is `VARCHAR(64)`:
 * `contract."authorization/policies".role` and its `records`/`system`/`flows` siblings, plus
 * `contract."quotas".role` through the `contract.role_name` DOMAIN.
 *
 * NAMED HERE BECAUSE IT WAS SPELLED THREE TIMES — `entity-schemas.ts`, `authorization-schemas.ts`
 * and `config-schemas.ts` each wrote `z.string().regex(ROLE_NAME_PATTERN, ROLE_NAME_MESSAGE)`.
 * Bounding `RoleNameSchema` (the DEFINITION) left all three REFERENCES unbounded, which
 * is the definition/reference drift {@link RoleNameSchema}'s own docblock exists about, reopened
 * one object over from where it was closed.
 */
export const PolicyRoleSchema = z.string()
    .max(SLUG_MAX_LENGTH, `role must be at most ${SLUG_MAX_LENGTH} characters (the width of contract."authorization/policies".role)`)
    .regex(ROLE_NAME_PATTERN, ROLE_NAME_MESSAGE);
