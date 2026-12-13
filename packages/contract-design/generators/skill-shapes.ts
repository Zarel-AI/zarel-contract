// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * SKILL.md schema-shape codegen.
 *
 * The `zarel-contract-design` skill's `SKILL.md` teaches contract structure in
 * hand-written prose. A handful of that prose's facts are *enumerations lifted
 * straight from the schema* — the top-level key list, the field `type` values,
 * the `authorization` section names — and those drift the moment the Zod schema
 * changes (they silently did, twice, in one session). Prose review can't prove an
 * enumeration is still complete.
 *
 * This module generates those enumerations from the canonical schema and injects
 * them into `SKILL.md` between `<!-- BEGIN/END GENERATED: <name> -->` markers, so
 * the drift-prone lists cannot go stale — a freshness test (`skill-shapes.test.ts`)
 * re-derives them from the live schema and asserts the markers match. The
 * surrounding explanatory prose stays hand-written; only the *shapes* are
 * generated.
 *
 * Extraction is by structural PATH (entities → fields → type), not by content
 * ("the enum that happens to contain `duration`"): if the schema is restructured,
 * navigation fails loudly rather than silently emitting the wrong list.
 */

import { readFileSync } from 'node:fs';
import { CONTRACT_SECTION_NAMES } from '@zarel-ai/contract';

/** The value of an OWN property, so a key such as `constructor` or `__proto__` reads as absent and never as an inherited member. */
function ownValue(bag: Record<string, unknown>, key: string): unknown {
    return Object.prototype.hasOwnProperty.call(bag, key) ? bag[key] : undefined;
}

/**
 * The subset of JSON Schema shape we navigate. Loosely typed on purpose — the
 * generated document is deeply nested and partially `$ref`-indirected; we only
 * read `properties`/`items`/`enum`/`required`/`$ref`.
 */
interface JsonNode {
    $ref?: string;
    $defs?: Record<string, JsonNode>;
    type?: string;
    enum?: unknown[];
    required?: string[];
    properties?: Record<string, JsonNode>;
    items?: JsonNode;
}

/**
 * The contract language's JSON Schema as `@zarel-ai/contract` PUBLISHES it (`@zarel-ai/contract/schema.json`): the AUTHORING shape,
 * what a contract YAML may contain before transforms. The skill reads the published document and never builds one from the package's
 * internals, so what it teaches is what the package at its pinned version states.
 */
export function publishedContractSchema(): JsonNode {
    return JSON.parse(readFileSync(require.resolve('@zarel-ai/contract/schema.json'), 'utf8')) as JsonNode;
}

function resolveRef(root: JsonNode, node: JsonNode | undefined): JsonNode {
    if (!node) {
        throw new Error('skill-shapes: expected a schema node, got undefined');
    }
    if (typeof node.$ref !== 'string') {
        return node;
    }
    // Local pointer only, e.g. "#/$defs/__schema3".
    const segments = node.$ref.replace(/^#\//, '').split('/');
    let target: unknown = root;
    for (const seg of segments) {
        if (target === null || typeof target !== 'object') {
            throw new Error(`skill-shapes: cannot resolve $ref "${node.$ref}"`);
        }
        target = ownValue(target as Record<string, unknown>, seg);
    }
    return resolveRef(root, target as JsonNode);
}

/** Resolve `node`, then descend into `properties[key]`. */
function prop(root: JsonNode, node: JsonNode, key: string): JsonNode {
    const resolved = resolveRef(root, node);
    const child = ownValue(resolved.properties ?? {}, key);
    if (!child) {
        throw new Error(`skill-shapes: expected property "${key}" — schema shape changed`);
    }
    return resolveRef(root, child);
}

/** Resolve `node` (an array schema), then descend into its `items`. */
function items(root: JsonNode, node: JsonNode): JsonNode {
    const resolved = resolveRef(root, node);
    if (!resolved.items) {
        throw new Error('skill-shapes: expected an array `items` — schema shape changed');
    }
    return resolveRef(root, resolved.items);
}

function enumValues(root: JsonNode, node: JsonNode): string[] {
    const resolved = resolveRef(root, node);
    if (!Array.isArray(resolved.enum)) {
        throw new Error('skill-shapes: expected an `enum` — schema shape changed');
    }
    return resolved.enum.map((v) => String(v));
}

function propertyNames(root: JsonNode, node: JsonNode): string[] {
    const resolved = resolveRef(root, node);
    if (!resolved.properties) {
        throw new Error('skill-shapes: expected `properties` — schema shape changed');
    }
    return Object.keys(resolved.properties);
}

/** The drift-prone facts, extracted from the schema by structural path. */
export interface SkillShapes {
    topLevelKeys: string[];
    requiredTopLevel: string[];
    fieldTypes: string[];
    authSpecSections: string[];
}

export function extractShapes(root: JsonNode): SkillShapes {
    // entities[] -> entity -> fields[] -> field -> type (enum of field types)
    const entity = items(root, prop(root, root, 'entities'));
    const field = items(root, prop(root, entity, 'fields'));
    const fieldType = prop(root, field, 'type');

    // `authorization` is a role→on-path record (no fixed `spec`/section
    // properties in the schema); the authorizable config sections come from the
    // canonical single source `CONTRACT_SECTION_NAMES`. Keep a drift guard that the
    // `authorization` section itself is still present in the contract schema.
    prop(root, root, 'authorization');

    return {
        topLevelKeys: propertyNames(root, root),
        requiredTopLevel: Array.isArray(root.required) ? root.required : [],
        fieldTypes: enumValues(root, fieldType),
        authSpecSections: [...CONTRACT_SECTION_NAMES],
    };
}

const code = (s: string): string => `\`${s}\``;
const codeList = (xs: string[]): string => xs.map(code).join(', ');

/**
 * The generated block names, in the order they appear in SKILL.md. Each needs a
 * matching `<!-- BEGIN/END GENERATED: <name> -->` marker pair in the document and
 * a case in `renderBlocks`.
 */
export const BLOCK_NAMES = [
    'toplevel-keys',
    'field-types',
    'authorization-spec-sections',
] as const;

/**
 * Render each generated block's INNER markdown (the text between the markers).
 * Keyed by block name.
 */
export function renderBlocks(shapes: SkillShapes): Record<string, string> {
    return {
        'toplevel-keys':
            `A contract has **${shapes.topLevelKeys.length} top-level keys** ` +
            // The empty case is REAL, not defensive: since composed contracts made
            // `roles` optional (an overlay/fragment YAML omits it by construction),
            // the schema requires nothing at the top level. Interpolating an empty
            // `codeList` rendered "(only  required)" — a sentence with a hole in it,
            // which is worse than either true statement it could have made.
            `${shapes.requiredTopLevel.length === 0
                ? '(none required)'
                : `(only ${codeList(shapes.requiredTopLevel)} required)`}:\n\n` +
            `${codeList(shapes.topLevelKeys)}.`,
        'field-types': codeList(shapes.fieldTypes),
        'authorization-spec-sections': codeList(shapes.authSpecSections),
    };
}

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A marker block, matched with any leading indentation captured in group 1 and
 * the current body captured in group 2. The block is placed on its own lines:
 * `<indent>BEGIN\n<body>\n<indent>END`. Content lines inherit `<indent>` so a
 * block nested inside a Markdown list item stays inside it.
 */
function blockRegExp(name: string): RegExp {
    const begin = escapeRegExp(`<!-- BEGIN GENERATED: ${name} -->`);
    const end = escapeRegExp(`<!-- END GENERATED: ${name} -->`);
    return new RegExp(`([ \\t]*)${begin}\\n([\\s\\S]*?)\\n[ \\t]*${end}`);
}

const indentLines = (text: string, indent: string): string =>
    text.split('\n').map((line) => (line.length > 0 ? indent + line : line)).join('\n');

const stripIndent = (text: string, indent: string): string =>
    indent.length === 0
        ? text
        : text.split('\n').map((line) => (line.startsWith(indent) ? line.slice(indent.length) : line)).join('\n');

/** Replace the body between each block's markers in `md`. Throws if a marker pair is missing. */
export function injectBlocks(md: string, blocks: Record<string, string>): string {
    let out = md;
    for (const [name, content] of Object.entries(blocks)) {
        const re = blockRegExp(name);
        if (!re.test(out)) {
            throw new Error(`skill-shapes: missing/malformed markers for block "${name}" in SKILL.md`);
        }
        out = out.replace(re, (_match, indent: string) => {
            const begin = `${indent}<!-- BEGIN GENERATED: ${name} -->`;
            const end = `${indent}<!-- END GENERATED: ${name} -->`;
            return `${begin}\n${indentLines(content, indent)}\n${end}`;
        });
    }
    return out;
}

/** Read the current (de-indented) body of each generated block from `md`. */
export function extractBlocks(md: string): Record<string, string> {
    const result: Record<string, string> = {};
    for (const name of BLOCK_NAMES) {
        const match = blockRegExp(name).exec(md);
        if (!match) {
            throw new Error(`skill-shapes: missing/malformed markers for block "${name}" in SKILL.md`);
        }
        const indent = match[1] ?? '';
        const body = match[2] ?? '';
        result[name] = stripIndent(body, indent);
    }
    return result;
}
