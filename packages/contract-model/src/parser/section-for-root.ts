// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { CONTRACT_SECTION_NAMES, type ContractSectionName } from '../domain/types/authorization.js';
import type { ContractRootName } from './contract-schema.js';

// ─────────────────────────────────────────────────────────────────────────────
// Which grant pays for editing a contract ROOT.
//
// Two surfaces have to answer this, and they used to answer it twice, by hand, in
// two packages: `UPSERT_WRITES_SECTION` in `contract-service` decided what a
// publish CHARGES, and `SECTION_FOR_ROOT` in the dashboard decided what the editor
// SHOWS. Nothing tied them together. They disagreed benignly — the editor
// under-offered — and the direction that hurts is the other one: an editor that
// offers a key the publish refuses puts the actor back in the "403 until you delete
// the key by hand" loop.
//
// The close is not a gate comparing the two. A gate that merely compares two
// implementations is weaker than not having two, and `import-service.ts`
// already states the same rule from the other side: "a gate that enumerates its
// subjects is the duplicated list it exists to forbid".
//
// So the map is DERIVED, not authored. The root set and the section set are the
// SAME SET except in two members, and those two members are the entire content of
// this question. The nineteen identity entries are written down nowhere, because a
// hand-maintained list of twenty where two carry information is that duplicated
// list, wherever it happens to live.
//
// WHY IT LIVES IN `parser/` AND NOT BESIDE `CONTRACT_SECTION_NAMES`. It needs the
// root type, which is `keyof SystemContract` — and `domain/` importing `parser/`
// closes a cycle: `contract-schema.ts` imports `authorization-schemas.ts`, which
// imports `CONTRACT_SECTION_NAMES` from `domain/types/authorization.ts` as a VALUE.
// The first draft of this put the block there behind an `import type`, which is
// erased and therefore inert — but a cycle nothing reports is one somebody
// completes later, and the failure mode is silent and total: `CONTRACT_SECTION_NAMES`
// evaluating as `undefined` during module init makes the section set EMPTY, and
// then every root resolves through the exception table and a publish charges
// nothing. `parser/` already depends on `domain/`, so from here the transition runs
// downhill and no cycle exists to complete.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Roots that are NOT a section of their own, and the section that pays for each.
 *
 * `spec_version` is a monotonic counter, not a declaration — a publish does not
 * persist what the document carries, the importer assigns it. `metadata` is the
 * honest payer: the grant that `PUT/PATCH /admin/metadata`, the column's single
 * writer, has always charged.
 *
 * `satisfies` is the gate, in BOTH directions: a new root that is not a section
 * does not compile until it is given a payer here, and an entry naming a root that
 * IS a section does not compile either.
 */
const ROOTS_THAT_ARE_NO_SECTION = {
    spec_version: 'metadata',
} as const satisfies Readonly<Record<Exclude<ContractRootName, ContractSectionName>, ContractSectionName>>;

/** Is this root a section in its own right — the nineteen identity entries. */
function isSectionRoot(root: ContractRootName): root is ContractRootName & ContractSectionName {
    return (CONTRACT_SECTION_NAMES as readonly string[]).includes(root);
}

/**
 * The authorizable section that pays for editing `root`.
 *
 * The single answer the publish gate and the dashboard editor both read, so the two
 * cannot drift into the loop described above.
 *
 * It REFUSES rather than returning `undefined` for a root it does not recognise.
 * The types make that unreachable from TypeScript, but this is an exported function
 * of a published package: JavaScript callers and `as`-widened values reach it too,
 * and the caller that matters is the publish gate, where an `undefined` section is
 * silently dropped by the filter it feeds — so the publish would charge NO grant for
 * that root. An authorization seam that answers "nothing" to a question it could not
 * understand fails open; this one fails closed and says which root it was.
 */
export function sectionForRoot(root: ContractRootName): ContractSectionName {
    if (isSectionRoot(root)) return root;
    const payer: ContractSectionName | undefined = ROOTS_THAT_ARE_NO_SECTION[root];
    if (payer === undefined) {
        throw new Error(
            `sectionForRoot: '${String(root)}' is not a contract root — it is neither one of the `
            + `${CONTRACT_SECTION_NAMES.length} authorizable sections nor a root with a declared payer. `
            + 'Refusing rather than answering with no section, which a publish gate reads as "charge nothing".',
        );
    }
    return payer;
}

/**
 * The mirror direction: sections no document root can declare, each with the reason
 * it has none. A publish can never charge one of these.
 *
 * The same `satisfies` gate, so a second such section cannot arrive unnoticed and be
 * charged to whatever a filter happens to do with it. It carries its reason as DATA
 * rather than as prose because the reason is the whole content of the entry — and
 * because a value the tests can read is a gate that can be falsified, where the
 * `Assert<Exactly<…>>` alias this replaces would have been the FIFTH verbatim copy
 * of that helper pair in the tree, added by the very commit that argues a
 * hand-copied declaration is the duplication it forbids.
 */
export const SECTIONS_NO_ROOT_DECLARES = {
    'channels/keys':
        'a channel\'s ingress keys are issued through their own route, never by a publish',
    'identity/keys':
        'API keys are issued and revoked through their own routes, never by a publish',
    labels:
        'the semantic plane is declared in each locale\'s sidecar, never by a root of the structural document; its charge is the label diff\'s',
} as const satisfies Readonly<Record<Exclude<ContractSectionName, ContractRootName>, string>>;
