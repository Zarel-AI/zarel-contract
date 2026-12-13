// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// Imported from SOURCE, not through the package name. The package barrels resolve to
// `dist`, so a package-name import here would have read the LAST BUILD: the first
// falsification run of this file passed with `isSectionRoot` inverted, because the
// mutation was in `src` and jest was reading a stale artifact. A test whose subject is
// this package's own behaviour must not be able to go green against yesterday's build.
import { CONTRACT_SECTION_NAMES, type ContractSectionName } from '../../src/domain/types/authorization.js';
import { sectionForRoot, SECTIONS_NO_ROOT_DECLARES } from '../../src/parser/section-for-root.js';
import { SystemContractSchema, type ContractRootName } from '../../src/parser/contract-schema.js';

/**
 * `sectionForRoot` is the ONE answer to "which grant pays for editing this contract
 * root". It replaced two hand-written tables — the publish gate's, in
 * `contract-service`, and the dashboard editor's, in the SPA — that nothing tied
 * together and that had already begun to differ.
 *
 * What the TYPES already prove, and what this file therefore does not restate: that
 * both exception tables are COMPLETE. Each is `satisfies` a total `Record` over an
 * `Exclude<…>`, so a new root with no declared payer and a new section with no root
 * are each a compile error. Three mutants confirmed they refuse.
 *
 * What no type can prove, and what this file is for: that the FUNCTION returns the
 * right section. `isSectionRoot` could be inverted and every one of those gates would
 * still compile — the signature is `(ContractRootName) => ContractSectionName` either
 * way. So the population is walked at RUNTIME, off the parser's own schema shape,
 * which is also the only census here that is not a list somebody typed.
 */
const ROOT_NAMES = Object.keys(SystemContractSchema.shape) as ContractRootName[];
const CATALOG: ReadonlySet<string> = new Set(CONTRACT_SECTION_NAMES);

describe('sectionForRoot — one root, one payer', () => {
    it('reads a non-trivial population out of the parser, not a list in this file', () => {
        // Guards the guard: if `.shape` ever stops answering, every clause below would
        // pass vacuously over an empty population.
        //
        // A floor, deliberately NOT `toBe(CONTRACT_SECTION_NAMES.length)`. The two counts
        // are equal only because the exceptions cancel — roots minus sections is
        // {spec_version}, sections minus roots is {channels/credentials} — so asserting
        // equality encodes a coincidence. A second carved-out section would redden THIS
        // clause, sending the next reader to the parser, when the invariant actually
        // violated is the completeness of SECTIONS_NO_ROOT_DECLARES.
        expect(ROOT_NAMES.length).toBeGreaterThan(15);
        expect(ROOT_NAMES).toContain('spec_version');
    });

    it('charges every root to a section the catalog actually contains', () => {
        // The failure this replaces, from the dashboard's own table: charging a root to
        // its own NAME. That reads correct for nineteen roots and hides the twentieth
        // from everyone — `spec_version` is a root that is no section, so no policy can
        // grant it and the check is permanently false.
        const unheldable = ROOT_NAMES
            .map((root) => [root, sectionForRoot(root)] as const)
            .filter(([, section]) => !CATALOG.has(section))
            .map(([root, section]) => `${root} → ${section}`);

        expect(unheldable).toEqual([]);
    });

    it('charges `spec_version` to `metadata`, the grant its single writer charges', () => {
        // The one root whose payer is not itself. `PUT/PATCH /admin/metadata` is the
        // column's only writer and has always charged `metadata`.
        expect(sectionForRoot('spec_version')).toBe('metadata');
    });

    it('charges a section root to itself, and does not reach for the exception table', () => {
        // The other branch. Inverting `isSectionRoot` passes the clause above (every
        // root would resolve through the exception table, or fail to) but not this one.
        for (const root of ROOT_NAMES.filter((r) => r !== 'spec_version')) {
            expect(sectionForRoot(root)).toBe(root);
        }
    });

    it('REFUSES a root it does not recognise, rather than answering with no section', () => {
        // Fail-closed, and the reason it matters is the caller: `sectionsTouchedByImport`
        // feeds this into a Set and then filters the catalog by it, so an `undefined`
        // would be dropped silently and the publish would charge NO grant for that root.
        // Unreachable from TypeScript; reachable from JavaScript and from any `as`-widened
        // value, and this is an exported function of a published package.
        expect(() => sectionForRoot('bogus_root' as ContractRootName)).toThrow(/not a contract root/);
    });

    it('leaves `channels/credentials` charged by no root at all, with its reason recorded', () => {
        // A section with no root: credentials are issued through their own route, so no
        // document declares them and no publish charges it. The publish gate used to
        // carry this as a hand-written `() => false`.
        const charged: ReadonlySet<ContractSectionName> = new Set(ROOT_NAMES.map(sectionForRoot));

        expect(charged.has('channels/credentials')).toBe(false);
        expect(CATALOG.has('channels/credentials')).toBe(true);
        // And the reason is DATA, so the declaration cannot rot into a bare name.
        expect(Object.keys(SECTIONS_NO_ROOT_DECLARES)).toEqual(
            CONTRACT_SECTION_NAMES.filter((s) => !(ROOT_NAMES as string[]).includes(s)),
        );
        expect(SECTIONS_NO_ROOT_DECLARES['channels/credentials']).toMatch(/own route/);
    });
});
