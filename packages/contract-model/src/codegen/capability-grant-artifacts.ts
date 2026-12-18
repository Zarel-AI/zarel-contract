// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * gen:capability-grants — the generator half of the `@gen:capability-writable` marker.
 *
 * **Which tables the capability writer may write is its own question.** The `@gen:producer` block
 * (`producer-ddl-artifacts.ts`) renders what guards each producer's rows on every table that holds a
 * producer, `contract.roles` included, where the platform's owner row lives beside a capability's
 * contributions. Whether THIS layer writes a table at all is a narrower fact: the kinds whose rows a
 * capability may produce (`contributableKinds()`). An earlier loop answered both with one set and handed
 * `zarel_capability` full CRUD on `contract.roles` while no bundle could contribute a role, authority
 * never exercised over the one table whose removal leaves a tenant with no owner. A bundle contributes
 * roles now, so the grant is generated again, as authorship; the DDL keeps the writer off the owner's
 * row and off the tenant's (T1 and the RESTRICTIVE `capability_own_rows` policy).
 *
 * **Why a generator.** The writable set is a catalog fact with no shadow in `information_schema`, so it
 * is rendered from the catalog into a marked block — the mechanism this repo uses for
 * `@gen:secret-owning-kinds` and `@gen:authorization-reference`.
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
