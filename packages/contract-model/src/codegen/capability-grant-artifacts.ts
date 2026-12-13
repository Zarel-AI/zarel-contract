// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * gen:capability-grants — the generator half of the `@gen:capability-writable` marker.
 *
 * **The DDL answered two different questions with one loop, and one answer was wrong.**
 * The `is_system` loop ranges over every `contract` table carrying the
 * discriminator column and, for each, creates the triggers, creates the three
 * RESTRICTIVE policies, AND grants `zarel_capability` full CRUD. The first two are
 * correct over that set: any discriminated table needs its writer's identity stamped
 * and needs the tenant plane fenced off its system rows.
 *
 * The grant is not. Carrying the discriminator says *"rows here may belong to a system
 * layer"*; it does not say *"THIS system layer writes here"*. `contract.roles` joined
 * the discriminated set because `zarel_platform` marks the owner envelope,
 * which is defined as always exactly the plan ceiling — while no bundle could
 * contribute a role. Measured on a live schema before this module existed:
 * `zarel_capability` held DELETE, INSERT, SELECT and UPDATE on `contract.roles` and had
 * never written a row there, because `CONTRIBUTABLE_KINDS` was `['channel','entity']`.
 * Authority never exercised, over the one table whose deletion leaves a tenant with no
 * owner — the very lockout that must be refused. A bundle contributes roles,
 * so the grant is generated again, as authorship; the DDL keeps the writer off the
 * owner's row and off the tenant's (T1 and the RESTRICTIVE `capability_own_rows` policy).
 *
 * **Why a generator rather than a second loop.** The writable set cannot be read out of
 * `information_schema`: it is a fact about which layer AUTHORS a kind, which lives in
 * the catalog (`systemLayer === 'capability'`) and has no shadow in the schema. Writing
 * the tables into the `DO $$` by hand would be exactly the forbidden hand-maintained list,
 * so the census is rendered from the catalog into a marked block — the mechanism this
 * repo already uses for `@gen:secret-owning-kinds`, `@gen:llm-providers`,
 * `@gen:embedding-providers` and `@gen:authorization-reference`.
 *
 * Pure string rendering, no imports of the real catalog: the consistency test injects a
 * phantom kind to falsify the gate, which a module reaching for the catalog internally
 * could not support.
 */

import type { DeclarationKind } from '../parser/declaration-kinds.js';

/**
 * Block markers for the generated GRANT statements.
 *
 * A block rather than a line, for the same reason the secret store's columns are one:
 * contributing a new kind must ADD a statement, not rewrite one.
 */
export const CAPABILITY_GRANT_BEGIN = '-- @gen:capability-writable:begin';
export const CAPABILITY_GRANT_END = '-- @gen:capability-writable:end';

/** The role the generated grants are addressed to. */
export const CAPABILITY_WRITER = 'zarel_capability';

/**
 * `contract.llm/services` → `contract."llm/services"`.
 *
 * The catalog stores a table unquoted because it is an identity, not SQL. A slash in
 * the name makes quoting mandatory here, so it happens at the one place that emits SQL.
 */
function quoteQualified(table: string): string {
    const dot = table.indexOf('.');
    if (dot === -1) throw new Error(`Catalog table '${table}' is not schema-qualified.`);
    return `${table.slice(0, dot)}."${table.slice(dot + 1)}"`;
}

/**
 * One `GRANT` per kind a capability bundle contributes.
 *
 * `SELECT` rides with the write verbs deliberately: the materializer reconciles the
 * names it finds against the bundles before writing, so a writer that could INSERT
 * without reading would have to reconcile blind.
 */
export function renderCapabilityGrants(kinds: readonly DeclarationKind[]): readonly string[] {
    if (kinds.length === 0) {
        // An empty render would silently leave the writer with no write surface at all,
        // and the tenant-visible symptom — contributed declarations never materialising —
        // looks nothing like its cause. Fail where the cause is.
        throw new Error(
            'No kind in the catalog is authored by the capability layer — '
            + `${CAPABILITY_WRITER} would hold no write grant and no bundle could materialise.`,
        );
    }
    return kinds.map(
        (k) => `GRANT SELECT, INSERT, UPDATE, DELETE ON ${quoteQualified(k.table)} TO ${CAPABILITY_WRITER};`,
    );
}

function replaceMarkedBlock(source: string, begin: string, end: string, block: readonly string[]): string {
    const lines = source.split('\n');
    const from = lines.findIndex((l) => l.includes(begin));
    const to = lines.findIndex((l) => l.includes(end));
    if (from === -1) throw new Error(`Codegen marker '${begin}' not found.`);
    if (to === -1) throw new Error(`Codegen marker '${end}' not found.`);
    if (to < from) throw new Error(`Codegen marker '${end}' precedes '${begin}'.`);
    return [...lines.slice(0, from + 1), ...block, ...lines.slice(to)].join('\n');
}

/**
 * Apply the generated block. **Idempotent by construction**, which is what lets the
 * consistency test be a single assertion — `apply(current) === current`.
 */
export function applyCapabilityGrants(ddl: string, kinds: readonly DeclarationKind[]): string {
    return replaceMarkedBlock(ddl, CAPABILITY_GRANT_BEGIN, CAPABILITY_GRANT_END, renderCapabilityGrants(kinds));
}
