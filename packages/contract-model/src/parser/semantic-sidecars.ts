// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { errorTextOf, isErr } from '@zarel-ai/core';
import { parse as parseYaml } from 'yaml';
import { parseLocale, type Locale } from './locale.js';
import { parseFailureTextOf } from './parse-failure-text.js';
import { ContractSemanticSchema, type ContractSemantic } from './semantic-schemas.js';
import { mergeSemantics, type SemanticMergeResult } from './semantic-merger.js';
import { buildStructuralResourceIndex, unionStructuralResourceIndexes, type StructuralContract } from './structural-resource-index.js';

/**
 * The semantic sidecars of a publication (`<name>.i18n.<locale>.yaml`), each parsed and validated, by locale (FR-008).
 * A sidecar of ANY locale that is unsupported, does not parse or fails its schema is refused: a language the author meant
 * to ship is never silently dropped. The one reading the publish and the offline validator share.
 */
export function parseSemanticSidecars(
    files: ReadonlyMap<string, string> | undefined,
): { readonly ok: true; readonly byLocale: Map<Locale, ContractSemantic> } | { readonly ok: false; readonly error: string } {
    const byLocale = new Map<Locale, ContractSemantic>();
    // `new Map<string, string>()`, not `new Map()`: the bare form is `Map<any, any>`, so the entries would be `any`.
    for (const [rawLocale, yamlText] of files ?? new Map<string, string>()) {
        const localeResult = parseLocale(rawLocale);
        if (isErr(localeResult)) return { ok: false, error: `Locale '${rawLocale}' is invalid: ${errorTextOf(localeResult.error)}` };
        const locale = localeResult.value;
        let raw: unknown;
        try {
            raw = parseYaml(yamlText);
        } catch (parseErr) {
            return { ok: false, error: `Semantic file for locale '${locale}' failed to parse: ${parseFailureTextOf(parseErr)}` };
        }
        const parsed = ContractSemanticSchema.safeParse(raw);
        if (!parsed.success) return { ok: false, error: `Semantic file for locale '${locale}' is invalid: ${parsed.error.message}` };
        byLocale.set(locale, parsed.data);
    }
    return { ok: true, byLocale };
}

/** What the sidecars name that the contract (and what is stored, when told) does not declare, merged: the offline validator's judgement of them. */
export function judgeSemanticSidecars(
    contract: StructuralContract,
    files: ReadonlyMap<string, string>,
    ownerRoleNames: ReadonlyArray<string> = [],
    /** What the caller says the tenant already stores: a sidecar may name it though this document omits it, as at publish. */
    stored?: StructuralContract,
): { readonly errors: ReadonlyArray<string>; readonly merged?: SemanticMergeResult } {
    const parsed = parseSemanticSidecars(files);
    if (!parsed.ok) return { errors: [parsed.error] };
    const own = buildStructuralResourceIndex(contract, ownerRoleNames);
    const index = stored === undefined ? own : unionStructuralResourceIndexes(own, buildStructuralResourceIndex(stored, ownerRoleNames));
    const merged = mergeSemantics(index, parsed.byLocale);
    return { errors: merged.refusals, merged };
}
