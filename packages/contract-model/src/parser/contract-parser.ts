// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Contract Parser
 *
 * Thin class that parses YAML into validated SystemContract,
 * delegating Zod validation to schema objects and cross-entity
 * validation to contract-validator functions.
 */

import { parse } from 'yaml';
import { z } from 'zod';
import {
    MAX_JSON_DEPTH,
    ValidationError,
    createLogger,
    describeDeepKeys,
    isPlainObject,
    keysNestedDeeperThan,
    nameKeys,
    ownValue,
} from '@zarel-ai/core';
import { authoredOperationViolations } from './derive-operation-edges.js';
import { SystemContractSchema, SystemSpecSchema, normalizeContract } from './contract-schema.js';
import type { SystemContract, SystemSpec, MergedContract } from './contract-schema.js';
import { validateContract, type ValidateContractOptions } from './contract-validator.js';
import { findRetiredKeys, findRetiredOnPaths, findRetiredPreconditionOps } from './retired-keys.js';

const logger = createLogger('ContractParser');

/**
 * THE DEEPEST ONE SECTION OF A CONTRACT DOCUMENT MAY NEST: twice `MAX_JSON_DEPTH`, the bound a value
 * sent as JSON is held to.
 *
 * The section bound has to hold a document wrapped around such a value. A value a JSON write accepts
 * at exactly `MAX_JSON_DEPTH` is stored, and then sits under its section's own structure when the
 * contract is exported: a flow step's `input` is the fifth level under `flows` (the list, a flow,
 * `steps`, a step, the input), an event effect's value the sixth under `events`. Held to the column
 * bound, that export would be refused when it is published back. Twice the bound leaves the
 * document as many levels of structure as a value has, and still sits well under the shallowest
 * walker that overflows (yaml `stringify`, at 632).
 */
const MAX_SECTION_DEPTH = 2 * MAX_JSON_DEPTH;

/**
 * How a contract's YAML is read: the YAML 1.2 core schema, and nothing beyond it. yaml also resolves
 * the YAML 1.1 tags `!!omap`, `!!set`, `!!timestamp` and `!!binary` by default, into a `Map`, a `Set`,
 * a `Date` and bytes, none of which the contract schema knows: `z.object` takes a `Map` document for
 * an empty one, so an upsert of a `!!omap` contract was accepted and applied nothing. Unresolved, such
 * a tag is read as the plain node under it (a list, a mapping, a string), which the schema judges.
 */
const CONTRACT_YAML = { resolveKnownTags: false, logLevel: 'error' } as const;

/**
 * Whether `value` reaches one mapping or list twice. A parsed document shares a node only through a
 * YAML alias to an anchored collection (`&a` … `*a`), and every walker after the parse expands the
 * share: a chain of aliases each naming the previous one twice is a few hundred bytes and 2^n nodes
 * to `JSON.stringify`, yaml `stringify` or a template walk. ITERATIVE, and it stops at the first
 * repeat, so it visits each node of a tree once.
 */
function reachesACollectionTwice(value: unknown): boolean {
    const seen = new Set<object>();
    const pending: unknown[] = [value];
    while (pending.length > 0) {
        const node = pending.pop();
        if (node === null || typeof node !== 'object') continue;
        if (seen.has(node)) return true;
        seen.add(node);
        for (const child of Object.values(node)) pending.push(child);
    }
    return false;
}

/**
 * A CONTRACT SECTION THAT REACHES ONE COLLECTION TWICE, OR NESTS PAST `MAX_SECTION_DEPTH`, IS REFUSED,
 * NAMING THE SECTION, ahead of every pass over the parsed tree.
 *
 * A contract usually arrives as YAML TEXT, which a screen over a JSON request body sees as one
 * scalar, so this parse is where its shape is judged. yaml's own `parse` stops only at a resource
 * limit, which moves with the process (measured between about 900 and 1000 levels for a flow mapping
 * on node 22), and a value it accepts below that is walked recursively wherever the contract is
 * stored, rendered back as YAML (632 levels) or run. A collection reached twice is refused first:
 * it is how a short document expands exponentially, and a value that contains itself through an
 * alias (`input: &x [*x]`), which a recursive walk would follow forever, is one. After that the
 * document is a tree, and its depth is walked once per node.
 *
 * Judged per top-level key, the way a request body is judged per property, so the refusal can name
 * it. A document that is not a mapping is judged whole; the schema refuses its shape after.
 */
function refuseUnwalkableSections(raw: unknown): void {
    const sections: Readonly<Record<string, unknown>> = isPlainObject(raw) ? raw : { '(document)': raw };
    const shared = Object.keys(sections).filter((section) => reachesACollectionTwice(ownValue(sections, section)));
    if (shared.length > 0) {
        throw new ValidationError([
            `A YAML alias repeats a mapping or list under ${nameKeys(shared)}. A contract is a tree: write `
            + 'the value out where it is used. Every walk over a shared value expands it, and a chain of '
            + 'aliases doubles it at each link.',
        ]);
    }
    const deep = keysNestedDeeperThan(sections, MAX_SECTION_DEPTH);
    if (deep.length === 0) return;
    throw new ValidationError([
        `${describeDeepKeys(deep)} deeper than ${MAX_SECTION_DEPTH} levels, the most a contract section `
        + 'accepts. A declared value is walked recursively when it is validated, stored, rendered and run, '
        + 'and one this deep overflows the stack.',
    ]);
}

/**
 * Rewrite Zod's "unrecognized_keys: value" error raised
 * by the strict ActionEffectWriteSchema into an actionable removal message
 * that points the author to the entity layer.
 */
function rewriteRemovedValueError(err: z.ZodError): z.ZodError {
    const rewritten = err.issues.map(issue => {
        if (
            issue.code === 'unrecognized_keys' &&
            (issue as z.ZodIssue & { keys?: string[] }).keys?.includes('value') &&
            issue.path.includes('actions') &&
            issue.path.includes('writes')
        ) {
            return {
                ...issue,
                message:
                    'Action effects.writes[].value is no longer a schema field. ' +
                    'actions.effects.writes names the fields the action writes, its input, and ' +
                    'never a value — the entity layer (field default, state-machine transitions, ' +
                    'payload validation) is the sole authority for written values. Remove the \'value:\' sub-field. ' +
                    `Path: ${issue.path.join('.')}.`,
            };
        }
        return issue;
    });
    return new z.ZodError(rewritten);
}

export class ContractParser {
    /**
     * `options` is forwarded verbatim to {@link validateContract} — see
     * {@link ValidateContractOptions} for the one member and why the publish path passes it.
     * Optional, so every existing caller keeps the full validation set.
     */
    static parse(yamlContent: string, options: ValidateContractOptions = {}): SystemContract {
        const raw: unknown = parse(yamlContent, CONTRACT_YAML);
        // FIRST, ahead of every pass over the parsed tree.
        refuseUnwalkableSections(raw);
        // Retired-key rejection. Runs on the RAW tree, BEFORE zod: the schema refuses a retired
        // key as merely unknown, and an author who wrote it from production needs its successor
        // named. The registries are empty until something retires after production
        // (`retired-keys.ts`), so today this pass refuses nothing.
        const retired = [...findRetiredKeys(raw), ...findRetiredOnPaths(raw), ...findRetiredPreconditionOps(raw)];
        if (retired.length > 0) throw new ValidationError(retired);
        let parsed;
        try {
            parsed = SystemContractSchema.parse(raw);
        } catch (e) {
            if (e instanceof z.ZodError) {
                throw rewriteRemovedValueError(e);
            }
            throw e;
        }
        // What an `opens` transition derives is refused where an author wrote it, judged before it is materialized.
        const authored = authoredOperationViolations(parsed);
        if (authored.length > 0) throw new ValidationError(authored);
        const contract = normalizeContract(parsed);
        const warnings = validateContract(contract, options);
        if (warnings.length > 0) {
            for (const w of warnings) {
                logger.warn(`[contract] ${w.message}`, { metadata: {
                    rule: w.rule,
                    // Each warning kind names its own coordinate. The `else` used to assume a
                    // closed set of two, so a third kind logged `undefined.undefined`.
                    ...('action_name' in w ? { action: w.action_name }
                        : 'phase_name' in w ? { phase: w.phase_name }
                            : { check: `${w.entity_name}.${w.check_name}` }),
                } });
            }
        }
        if (!Array.isArray(warnings)) {
            // Defensive: future-proof against breaking validateContract's signature.
            throw new ValidationError(['validateContract returned a non-array — internal contract'] as never);
        }
        return contract;
    }

    static parseSystemSpec(yamlContent: string): SystemSpec {
        const raw: unknown = parse(yamlContent);
        return SystemSpecSchema.parse(raw);
    }

    static parseWithSystemLayer(
        productYaml: string,
        systemYaml?: string,
    ): MergedContract {
        const contract = ContractParser.parse(productYaml);
        const systemSpec = systemYaml ? ContractParser.parseSystemSpec(systemYaml) : null;
        return { contract, systemSpec };
    }
}
