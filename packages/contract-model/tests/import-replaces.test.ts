// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import {
    REPLACEABLE_ROOTS, ImportAddsSchema, ImportReplacesSchema, carriedRoots, importScopeOf, replacesCarriedBy, resolveImportReplaces,
} from '../src/authoring/schemas';

const NONE = { kind: 'none' } as const;
const ALL = { kind: 'all' } as const;
const only = (...roots: Array<(typeof REPLACEABLE_ROOTS)[number]>) => ({ kind: 'only', only: roots }) as const;

describe('what an import request replaces is its own statement (change 13)', () => {
    it('is a selector of roots: `all`, a non-empty `only`, or `none`, and nothing else', () => {
        expect(ImportReplacesSchema.safeParse({ kind: 'all' }).success).toBe(true);
        expect(ImportReplacesSchema.safeParse({ kind: 'only', only: ['flows', 'roles'] }).success).toBe(true);
        expect(ImportReplacesSchema.safeParse({ kind: 'none' }).success).toBe(true);
        expect(ImportReplacesSchema.safeParse({ kind: 'only', only: [] }).success).toBe(false);
        expect(ImportReplacesSchema.safeParse({ kind: 'only', only: ['spec_version'] }).success).toBe(false);
        // A kind carries only its own payload, and the bare spellings of before are refused.
        expect(ImportReplacesSchema.safeParse({ kind: 'all', only: ['flows'] }).success).toBe(false);
        expect(ImportReplacesSchema.safeParse({ kind: 'none', only: ['flows'] }).success).toBe(false);
        expect(ImportReplacesSchema.safeParse({ kind: 'upsert' }).success).toBe(false);
        expect(ImportReplacesSchema.safeParse('all').success).toBe(false);
        expect(ImportReplacesSchema.safeParse(['flows', 'roles']).success).toBe(false);
        expect(ImportReplacesSchema.safeParse(undefined).success).toBe(false);
    });

    it('reads what a document carries off the document as written, never off defaults', () => {
        expect(carriedRoots({ spec_version: '1.0', metadata: { name: 't' }, roles: [] })).toEqual(['roles']);
        expect(carriedRoots({ metadata: { name: 't', domain: 'd' } })).toEqual(['metadata']);
        expect(carriedRoots({ entities: [] })).toEqual(['entities']);
        expect(carriedRoots('not a mapping')).toEqual([]);
    });

    it('keeps a root the request does not name, and refuses a document that carries one, naming it', () => {
        const verdict = resolveImportReplaces(only('flows'), NONE, { flows: [], roles: [] });
        expect(verdict.ok).toBe(false);
        expect(verdict.ok ? [] : verdict.errors).toEqual([expect.stringContaining('`roles`')]);
    });

    it('replaces a root the document leaves out: it is named by the request alone', () => {
        const verdict = resolveImportReplaces(only('flows', 'roles'), NONE, { flows: [] });
        expect(verdict.ok && [...verdict.replaced].sort()).toEqual(['flows', 'roles']);
        expect(verdict.ok && verdict.added.size).toBe(0);
        expect(verdict.ok && verdict.everything).toBe(false);
    });

    it('resets the contract only for the kind `all`, never for a list that names every root', () => {
        const all = resolveImportReplaces(ALL, NONE, {});
        expect(all.ok && all.everything).toBe(true);
        expect(all.ok && all.replaced.size).toBe(REPLACEABLE_ROOTS.length);
        const listed = resolveImportReplaces(only(...REPLACEABLE_ROOTS), NONE, {});
        expect(listed.ok && listed.everything).toBe(false);
    });

    it('replaces nothing for `none`', () => {
        const verdict = resolveImportReplaces(NONE, NONE, {});
        expect(verdict.ok && verdict.replaced.size).toBe(0);
        expect(verdict.ok && verdict.everything).toBe(false);
    });

    it('turns a document into the request of a caller whose document is the truth for what it carries', () => {
        expect(replacesCarriedBy('roles: []\nentities: []\n')).toEqual({ kind: 'only', only: ['entities', 'roles'].sort((a, b) => REPLACEABLE_ROOTS.indexOf(a as never) - REPLACEABLE_ROOTS.indexOf(b as never)) });
        expect(() => replacesCarriedBy('spec_version: "1.0"\n')).toThrow(/carries no contract root/);
    });
});

describe('what an import request adds is its own statement, the fragment\'s', () => {
    it('is a selector of roots, which defaults to `none` when the request leaves it out', () => {
        expect(ImportAddsSchema.parse(undefined)).toEqual(NONE);
        expect(ImportAddsSchema.parse({ kind: 'only', only: ['llm', 'authorization'] })).toEqual(only('llm', 'authorization'));
        expect(ImportAddsSchema.safeParse({ kind: 'only', only: [] }).success).toBe(false);
        expect(ImportAddsSchema.safeParse({ kind: 'only', only: ['spec_version'] }).success).toBe(false);
        expect(ImportAddsSchema.safeParse('all').success).toBe(false);
    });

    it('names the roots the document\'s members are written into, removing nothing', () => {
        const verdict = resolveImportReplaces(NONE, only('llm', 'authorization'), { llm: {}, authorization: [] });
        expect(verdict.ok && [...verdict.added].sort()).toEqual(['authorization', 'llm']);
        expect(verdict.ok && verdict.replaced.size).toBe(0);
        expect(verdict.ok && verdict.everything).toBe(false);
    });

    it('refuses a document that carries a root neither `replaces` nor `adds` names, naming it', () => {
        const verdict = resolveImportReplaces(only('flows'), only('llm'), { flows: [], llm: {}, roles: [] });
        expect(verdict.ok).toBe(false);
        expect(verdict.ok ? [] : verdict.errors).toEqual([expect.stringContaining('`roles`')]);
        // A root one of them names is not refused.
        expect(resolveImportReplaces(only('flows'), only('llm'), { flows: [], llm: {} }).ok).toBe(true);
    });

    it('refuses a root named by both: it is replaced whole or added to, not both', () => {
        const verdict = resolveImportReplaces(only('flows', 'llm'), only('llm'), {});
        expect(verdict.ok).toBe(false);
        expect(verdict.ok ? [] : verdict.errors).toEqual([expect.stringContaining('`llm` is in both')]);
        expect(resolveImportReplaces(ALL, only('llm'), {}).ok).toBe(false);
    });
});

describe('completeness decides what a request does with the roots a document carries', () => {
    const YAML = 'roles: []\nentities: []\nllm: {}\n';

    it('a COMPLETE document replaces every root it carries and adds nothing', () => {
        expect(importScopeOf(YAML, 'complete')).toEqual({ replaces: { kind: 'only', only: ['entities', 'roles', 'llm'] }, adds: NONE });
    });

    it('a FRAGMENT replaces nothing and adds the roots it carries', () => {
        expect(importScopeOf(YAML, 'fragment')).toEqual({ replaces: NONE, adds: { kind: 'only', only: ['entities', 'roles', 'llm'] } });
    });

    it('is the one reading `replacesCarriedBy` takes its `replaces` from', () => {
        expect(replacesCarriedBy(YAML)).toEqual(importScopeOf(YAML, 'complete').replaces);
    });

    it('is refused for a document that carries no root, for either completeness', () => {
        for (const completeness of ['complete', 'fragment'] as const) {
            expect(() => importScopeOf('spec_version: "1.0"\n', completeness)).toThrow(/carries no contract root/);
        }
    });

    it('resolves, for what it returns, to the request the completeness names', () => {
        const doc = { roles: [], llm: {} };
        const complete = importScopeOf(YAML, 'complete');
        const fragment = importScopeOf(YAML, 'fragment');
        const asComplete = resolveImportReplaces(complete.replaces, complete.adds, { ...doc, entities: [] });
        const asFragment = resolveImportReplaces(fragment.replaces, fragment.adds, { ...doc, entities: [] });
        expect(asComplete.ok && [...asComplete.replaced].sort()).toEqual(['entities', 'llm', 'roles']);
        expect(asComplete.ok && asComplete.added.size).toBe(0);
        expect(asFragment.ok && asFragment.replaced.size).toBe(0);
        expect(asFragment.ok && [...asFragment.added].sort()).toEqual(['entities', 'llm', 'roles']);
    });

    it('a services-only birth document is a fragment: it adds `payments` and replaces nothing, so the owner and default `authorization` it never carries stays', () => {
        const services = 'spec_version: "1.0"\npayments:\n  services: []\n';
        const scope = importScopeOf(services, 'fragment');
        const verdict = resolveImportReplaces(scope.replaces, scope.adds, { payments: { services: [] } });
        expect(scope).toEqual({ replaces: NONE, adds: { kind: 'only', only: ['payments'] } });
        expect(verdict.ok && verdict.replaced.size).toBe(0);
        expect(verdict.ok && verdict.replaced.has('authorization')).toBe(false);
        expect(verdict.ok && [...verdict.added]).toEqual(['payments']);
    });
});
