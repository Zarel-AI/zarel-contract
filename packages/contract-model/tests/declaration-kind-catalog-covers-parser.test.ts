// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * T011 — the catalog is the source the parser derives from.
 *
 * The property T011 asks for is that **an unregistered kind has no parser entry and
 * no storage**. This gate delivers the authoring half; `declaration-kind-catalog-covers-schema`
 * delivers the storage half. Together, adding a kind to the catalog forces both a
 * table and a document key, and adding either without the catalog fails.
 *
 * ## Why coverage, and not a generated schema
 *
 * "Derive the parser from the catalog" could mean generating `SystemContractSchema`
 * from catalog entries. It should not. Each section's shape is genuinely different —
 * an array of entities, a record of transient schemas, a singleton config object,
 * a nested `llm.services[]` — so a generator would need per-kind shape descriptors
 * in the catalog, which is Zod reimplemented one layer down. That trades a readable,
 * type-checked schema for a less readable one plus a code generator, and buys
 * nothing the coverage assertion does not already guarantee.
 *
 * The catalog owns WHICH kinds exist. Zod owns WHAT each one looks like. Both are
 * single sources; neither is the other's.
 */

import { SystemContractSchema } from '../src/parser/contract-schema';
import { DECLARATION_KINDS } from '../src/parser/declaration-kinds';

/** Top-level document keys, read off the Zod object rather than transcribed. */
function parserSections(): string[] {
    return Object.keys(SystemContractSchema.shape).sort();
}

/**
 * Document keys that carry no declaration kind, each with the reason.
 *
 * `spec_version` and `metadata` are not declarations: one is the document's own
 * format version, the other the tenant's identity and presentation, which FR-018
 * keeps on the identity record.
 */
const NOT_DECLARATION_SECTIONS: ReadonlyMap<string, string> = new Map([
    ['spec_version', 'The document format version — a property OF the document, not a declaration in it.'],
    ['metadata', 'Tenant identity and presentation. FR-018 keeps identity on the identity record.'],
]);

/**
 * Sections whose STORAGE is still undecided — a tracked open question, not an
 * exemption.
 *
 * These are the configuration blobs that live as JSONB on `contract.tenants` today.
 * FR-018/T051 removes them from the identity row and data-model §5 says they "stop
 * existing as per-tenant storage" — but a tenant's own declared value must be stored
 * SOMEWHERE, because `loadTenantContract` assembles the contract from tables, not
 * from the document. Where that lands is genuinely unresolved (see T083).
 *
 * Deliberately shaped as a DRAINING list, the same bidirectional pattern
 * `no-db-in-application.test.ts` uses: an entry that no longer matches also fails,
 * so the list cannot quietly outlive the decision it is waiting on.
 */
const STORAGE_UNDECIDED: ReadonlyMap<string, string> = new Map([
    // EMPTIED 2026-07-27 by research R10: `timezone` and `governance` are
    // `tenant-singleton` kinds and now carry catalog entries. The list stays,
    // with its drain leg, because the next config kind to arrive should have to
    // justify its absence rather than slip in unnoticed.
]);

// NOT listed above, deliberately: `treatment`. It IS claimed — by `treatment_profile`,
// which has a table — so top-level coverage
// holds. Its residual (`treatment` baseline and `treatment/rails`) stays a
// tenant-singleton column per R10, and expressing sub-path storage state in a
// parser-coverage gate would be this gate overreaching into another's invariant.

describe('T011 — the catalog covers the contract parser', () => {
    it('every catalog section is a real top-level document key', () => {
        const sections = new Set(parserSections());
        const unknown = [...new Set(DECLARATION_KINDS.map((k) => k.section))]
            .filter((section): section is string => section !== null)
            .filter((section) => !sections.has(section))
            .sort();

        expect(unknown).toEqual([]);
    });

    it('every top-level document key maps to a kind, or is excluded with a reason', () => {
        const claimed = new Set(DECLARATION_KINDS.map((k) => k.section).filter((s) => s !== null));
        const orphaned = parserSections()
            .filter((section) => !claimed.has(section))
            .filter((section) => !NOT_DECLARATION_SECTIONS.has(section))
            .filter((section) => !STORAGE_UNDECIDED.has(section));

        expect(orphaned).toEqual([]);
    });

    it('the undecided-storage list drains — an entry that is now covered must be removed', () => {
        // Without this leg the list is an exemption that outlives its reason. With
        // it, T083 landing forces the entry out and the gate tightens by itself.
        const claimed = new Set(DECLARATION_KINDS.map((k) => k.section).filter((s) => s !== null));
        const sections = new Set(parserSections());
        const stale = [...STORAGE_UNDECIDED.keys()]
            .filter((section) => !sections.has(section) || claimed.has(section))
            .sort();

        expect(stale).toEqual([]);
    });

    it('a kind with no document section is not tenant-authorable, and says why', () => {
        // `semantic_label` is authored in the per-locale semantic files, which are a
        // separate input to the same publish. It is a real declaration with real
        // storage — so `section: null` records "not in THIS document", never "not a
        // declaration". An issued channel credential is NOT one: it is
        // authored in no input to a publish at all, so it is no kind, and the
        // schema gate's `NOT_DECLARATIONS` says why.
        const unauthored = DECLARATION_KINDS.filter((k) => k.section === null).map((k) => k.kind);
        expect(unauthored.sort()).toEqual(['semantic_label']);
    });
});
