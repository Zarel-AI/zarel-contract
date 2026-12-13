// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';
import type { ActionDefinition, TreatmentBehavior } from './domain/types/index.js';
import { parseFailureTextOf } from './parser/parse-failure-text.js';
import { ContractParser, type SystemContract, type ValidateContractOptions, LLMProviderConfigSchema } from './parser/index.js';

type LLMConfig = z.infer<typeof LLMProviderConfigSchema>;

/**
 * The agent-surface roots, collected for callers that want them
 * together. This is a RETURN shape, not a nesting level — the authored document
 * has no container for these; each is a root.
 */
type AgentSurfaceConfig = {
    llm?: LLMConfig;
    treatment?: TreatmentBehavior;
};

export function parseContract(yamlContent: string): SystemContract {
    return ContractParser.parse(yamlContent);
}

export function extractTreatmentFromYAML(yamlContent: string): TreatmentBehavior | undefined {
    return ContractParser.parse(yamlContent).treatment as TreatmentBehavior | undefined;
}

/**
 * There is no `runtime` block to extract any more. The agent-surface
 * roots are collected from the top level into one object for callers that want
 * them together (the exporter, the importer), without reintroducing a nesting
 * level in the authored document.
 */
export function extractAgentSurfaceFromYAML(yamlContent: string): AgentSurfaceConfig {
    const contract = ContractParser.parse(yamlContent);
    return {
        llm: contract.llm,
        treatment: contract.treatment,
    } as AgentSurfaceConfig;
}

export function extractActionsFromYAML(yamlContent: string): ActionDefinition[] {
    return (ContractParser.parse(yamlContent).actions || []) as ActionDefinition[];
}

/** One entry of a Zod-shaped issue list, duck-typed — see `describeThrown`. */
interface IssueLike {
    readonly path?: ReadonlyArray<string | number>;
    readonly message?: string;
}

/**
 * Render whatever `ContractParser.parse` threw into author-facing lines.
 *
 * Duck-typed on `issues`, deliberately, NOT `instanceof`. Zod v4's `ZodError` no longer
 * extends `Error` — the thrown value's prototype chain is `ZodError -> Object` — so the
 * obvious `error instanceof Error ? error.message : 'Unknown error'` guard falls straight
 * through to the constant and discards a complete, path-by-path report. That is how every
 * schema-invalid contract publish came to answer `YAML parsing error: Unknown error`,
 * naming nothing the author could act on (found driving a real publish).
 *
 * Duck typing also survives the failure modes `instanceof ZodError` would share: a second
 * zod copy in the tree, or a realm boundary, where class identity stops matching while the
 * shape stays perfectly readable.
 */
function describeThrown(error: unknown): { prefix: string; details: string[] } {
    const candidate = typeof error === 'object' && error !== null
        ? (error as { issues?: unknown })
        : undefined;

    if (Array.isArray(candidate?.issues) && candidate.issues.length > 0) {
        // A SCHEMA REFUSAL IS NOT A PARSE FAILURE, and calling it one sends the author looking
        // for a syntax problem that is not there. The document parsed: what failed is a
        // rule about what it says. This mattered the moment `uniqueNames` moved the duplicate-name
        // refusals into the schema — `Duplicate field name 'title'` came back reading
        // `YAML parsing error: …`, and any caller branching on that prefix to tell the two apart
        // misclassified the whole family.
        return {
            prefix: 'Contract validation error',
            details: (candidate.issues as IssueLike[]).map((issue) => {
                const path = (issue.path ?? []).join('.');
                return `${path === '' ? '(root)' : path}: ${issue.message ?? 'invalid value'}`;
            }),
        };
    }
    // The parser's own rules (`ValidationError`: the depth screen, tool-name collisions, a retired
    // key) refuse a document that parsed too, and carry their sentences as `errors`. Duck-typed for
    // the same reason `issues` is.
    const errors = (candidate as { errors?: unknown } | undefined)?.errors;
    if (Array.isArray(errors) && errors.length > 0 && errors.every((e) => typeof e === 'string')) {
        return { prefix: 'Contract validation error', details: errors as string[] };
    }
    // Anything else is named, never quoted: a YAML error by its code and position, one of ours by its
    // words, any other by its class and code.
    return { prefix: 'YAML parsing error', details: [parseFailureTextOf(error)] };
}

/**
 * THE DUPLICATE-FIELD LOOP THAT USED TO LIVE HERE IS GONE.
 *
 * It parsed, and then walked every entity re-checking that its field names were unique, because
 * `FieldSchema`'s array carried no uniqueness rule and this door needed one. That is a caller
 * compensating for a missing rule in the shared seam: the compensation covered THIS door and no
 * other, so the same document published through `ContractParser.parse` directly was accepted.
 *
 * `entities[].fields[]` now carries the rule (`uniqueNames`), so the parse throws and the loop
 * could never have run again — it accumulated into an `errors` array that was necessarily empty.
 * Deleting it is what makes the two doors give one answer; keeping it would have left a second
 * spelling of a rule that had just acquired a first.
 */
export function validateYAMLContent(
    yamlContent: string,
    // Forwarded verbatim to the parser. This function is the FIRST parse the publish path
    // performs (`prepareAuthorizedImport` calls it before its own), so a validation the publish
    // path defers has to be deferrable here too, or the deferral is defeated one line earlier and
    // the false refusal it exists to remove arrives anyway.
    //
    // A refusal from the parser's own rules (`ValidationError`, which `validateToolNameCollisions`
    // throws) reads `Contract validation error` like a schema refusal: it used to fall to the
    // `message` branch and read `YAML parsing error: …`, naming the one thing that did not go wrong.
    options: ValidateContractOptions = {},
): { valid: boolean; errors: string[] } {
    try {
        ContractParser.parse(yamlContent, options);
        return { valid: true, errors: [] };
    } catch (error) {
        const { prefix, details } = describeThrown(error);
        return { valid: false, errors: details.map(detail => `${prefix}: ${detail}`) };
    }
}
