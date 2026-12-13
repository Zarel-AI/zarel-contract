// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';
import { parse as parseYaml } from 'yaml';
import type { ContractRootName } from './contract-schema.js';
import { selectorOf, only, selectNone, type Selector } from './selector-schema.js';

// ─────────────────────────────────────────────────────────────────────────────
// What an import request replaces (change 13).
//
// A document is a contract, exported as it is stored; it never says what a publication of it
// destroys. The REQUEST does: `replaces` is a selector (`{ kind: all }` or `{ kind: only, only: [roots] }`), and it is required —
// an absent section in a document is never read as an instruction, in either direction.
//
//   - a root in `replaces` is replaced whole: the document's members are written and every stored
//     member the document does not carry is removed (a root the document leaves out becomes empty);
//   - a root not in `replaces` is kept as stored, which is written in the request and never implied
//     by an absence;
//   - a document that carries a root not in `replaces` is refused, naming the root.
//
// `spec_version` is not replaceable: the importer assigns it, and a document carrying it asks for
// nothing.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Every root a request can replace — the roots of the contract but `spec_version`.
 *
 * `satisfies` is the gate in one direction (a name here that is no root does not compile) and
 * {@link ReplaceableRootsAreTotal} in the other (a root added to the contract and missing here does
 * not compile either), so the list is the root set, not a copy of it.
 */
export const REPLACEABLE_ROOTS = [
    'metadata', 'entities', 'roles', 'authorization', 'actions', 'schemas', 'capabilities', 'flows',
    'constraints', 'events', 'llm', 'embeddings', 'payments', 'treatment', 'channels', 'mcp_servers',
    'schedules', 'quotas', 'timezone', 'identity',
] as const satisfies ReadonlyArray<Exclude<ContractRootName, 'spec_version'>>;

export type ReplaceableRoot = (typeof REPLACEABLE_ROOTS)[number];

type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type ReplaceableRootsAreTotal = Exactly<ReplaceableRoot, Exclude<ContractRootName, 'spec_version'>> extends true ? true : never;
const replaceableRootsAreTotal: ReplaceableRootsAreTotal = true;
void replaceableRootsAreTotal;

/**
 * The request's `replaces`: the roots it replaces whole, chosen by a named kind (the one selector). Required; there is no default.
 * `{ kind: none }` is a request that replaces nothing — a fragment that only {@link ImportAdds adds}.
 */
export type ImportReplaces = Selector<ReplaceableRoot>;

export const ImportReplacesSchema = selectorOf(z.enum(REPLACEABLE_ROOTS), { emptyMessage: '`replaces` of kind `only` lists at least one root', none: true })
    .describe('What this request replaces: `{ kind: all }`, `{ kind: only, only: [<root>, …] }` for the root sections it replaces whole, or `{ kind: none }`. Required.');

/**
 * The request's `adds`: the roots whose carried members the request writes into what is stored, removing nothing — the request of a
 * FRAGMENT, a document that is not the whole of the roots it carries (a birth setup's services and their `use` grants). It is written in
 * the request and never implied by a document being short: only a complete document replaces. `{ kind: none }` is the default.
 */
export type ImportAdds = Selector<ReplaceableRoot>;

export const ImportAddsSchema = selectorOf(z.enum(REPLACEABLE_ROOTS), { emptyMessage: '`adds` of kind `only` lists at least one root', none: true })
    .default(() => selectNone())
    .describe('The root sections whose carried members this request adds to what is stored, removing nothing: a fragment\'s. Defaults to `{ kind: none }`.');

/**
 * The roots a raw document CARRIES, read off the document as written and never off the parsed one,
 * because the schema defaults `roles`, `entities` and `metadata`, which erases exactly this.
 *
 * `spec_version` asks for nothing. `metadata` carries only what it declares beyond the tenant's
 * identity (`name`), which every document states.
 */
export function carriedRoots(raw: unknown): ReadonlyArray<ReplaceableRoot> {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
    const doc = raw as Record<string, unknown>;
    return REPLACEABLE_ROOTS.filter((root) => {
        if (!Object.prototype.hasOwnProperty.call(doc, root)) return false;
        if (root !== 'metadata') return true;
        const metadata = doc.metadata;
        return typeof metadata === 'object' && metadata !== null
            && Object.keys(metadata).some((key) => key !== 'name');
    });
}

/** The verdict of {@link resolveImportReplaces}. */
export type ResolvedReplaces =
    | {
        readonly ok: true;
        /** The roots replaced whole: written from the document, and emptied where it leaves them out. */
        readonly replaced: ReadonlySet<ReplaceableRoot>;
        /** The roots the document's members are added to, nothing removed. */
        readonly added: ReadonlySet<ReplaceableRoot>;
        /**
         * `replaces` was `{ kind: all }`: the tenant's contract is reset and rebuilt from the document, which a tenant holding
         * records of its entities refuses. A list naming every root replaces each by name instead, and refuses nothing a record holds.
         */
        readonly everything: boolean;
    }
    | { readonly ok: false; readonly errors: ReadonlyArray<string> };

const rootsOf = (selector: Selector<ReplaceableRoot>): ReadonlySet<ReplaceableRoot> =>
    new Set<ReplaceableRoot>(selector.kind === 'all' ? REPLACEABLE_ROOTS : selector.kind === 'only' ? selector.only : []);

/**
 * The one resolver: what `replaces`, `adds` and the document in hand come to — what is replaced, what is added to and what is
 * kept. Every route and every caller of an import reads it through the importer, so no per-route reading of an absence exists.
 *
 * A root the document carries that neither names is refused, naming it: the request would otherwise write a section its own
 * statement says it leaves alone. A root named by both is refused: it cannot be replaced whole and added to.
 */
export function resolveImportReplaces(replaces: ImportReplaces, adds: ImportAdds, rawDocument: unknown): ResolvedReplaces {
    const replaced = rootsOf(replaces);
    const added = rootsOf(adds);
    const errors = [
        ...[...added].filter((root) => replaced.has(root)).map((root) => `\`${root}\` is in both \`replaces\` and \`adds\`: a root is replaced whole or added to, not both.`),
        ...carriedRoots(rawDocument)
            .filter((root) => !replaced.has(root) && !added.has(root))
            .map((root) => `the document carries \`${root}\`, which \`replaces\` and \`adds\` do not name: add \`${root}\` to one of them, or leave it out of the document.`),
    ];
    if (errors.length > 0) return { ok: false, errors };
    return { ok: true, replaced, added, everything: replaces.kind === 'all' };
}

/**
 * COMPLETENESS decides what a request does with the roots a document carries — in this one place, so no fragment repeats a
 * complete document's request. A COMPLETE document (one the caller ships, or one read from a source)
 * is the truth for every root it carries: they are replaced whole. A FRAGMENT (a document composed of what it adds) replaces
 * nothing and adds its carried roots.
 */
export function importScopeOf(yamlText: string, completeness: 'complete' | 'fragment'): { readonly replaces: ImportReplaces; readonly adds: ImportAdds } {
    const roots = carriedRoots(parseYaml(yamlText));
    if (roots.length === 0) throw new Error('the document carries no contract root, so a request over it changes nothing');
    return completeness === 'complete' ? { replaces: only(roots), adds: selectNone() } : { replaces: selectNone(), adds: only(roots) };
}

/**
 * The `replaces` of a caller whose document IS the truth for the roots it carries: a convergence, a seed, a promotion of a
 * file — a COMPLETE document ({@link importScopeOf}). The request says it — the list is written into it — so what the document
 * leaves out stays as stored, and what it carries is replaced whole. A document carrying no root has nothing to replace and no
 * publication to make, so it is refused here, where the caller can see why, rather than sent as a request that replaces nothing.
 */
export function replacesCarriedBy(yamlText: string): ImportReplaces {
    return importScopeOf(yamlText, 'complete').replaces;
}
