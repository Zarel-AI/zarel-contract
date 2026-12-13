// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Cross-field validators for `mcp_servers`.
 *
 * These validators run inside `superRefine` on `SystemContractSchema` and
 * operate against the full parsed contract so they can reference
 * `entities`, `roles`, and the `mcp_servers` array together.
 *
 * Each function accepts the parsed contract plus a Zod refinement context
 * and emits issues via `ctx.addIssue`. No throwing; no side effects.
 */

import { z } from 'zod';
import { mcpToolOf } from '../domain/types/authorization.js';
import { get, has } from '../field-types/index.js';
import { CrossRootReferenceCollector } from './reference-error.js';

interface McpServerLike {
    readonly namespace: string;
    readonly transport: string;
    readonly url?: string;
    readonly allowed_tools: ReadonlyArray<{
        readonly name: string;
    }>;
}

// `mcp_servers` is a ROOT, no longer nested under the dissolved block.
//
// This interface is structural and every field is optional, so when the block
// dissolved it kept type-checking against the new contract while
// the old nested accessor was permanently `undefined` — silently disabling every
// validator below. Nothing in the type system could catch that. Hence the
// `mcp_servers`-shaped fixture assertion in the parser tests: the validators
// must be observed FIRING, not merely compiling.
interface ContractLike {
    readonly entities?: ReadonlyArray<{ readonly name: string }>;
    readonly mcp_servers?: ReadonlyArray<McpServerLike>;
    readonly authorization?: ReadonlyArray<{ readonly role: string; readonly grants: ReadonlyArray<{ readonly on: string }> }>;
}

// ============================================================================
// VALIDATOR 1 — Transport / URL consistency
// ============================================================================

export function validateTransportUrl(contract: ContractLike, ctx: z.RefinementCtx): void {
    const servers = contract.mcp_servers;
    if (!servers) return;
    servers.forEach((server, index) => {
        if (server.transport === 'http' && (!server.url || server.url.length === 0)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['mcp_servers', index, 'url'],
                message: `mcp_servers[${index}] transport='http' requires a 'url' field.`,
            });
        }
    });
}

// ============================================================================
// VALIDATOR 2 — Namespace uniqueness within contract
// ============================================================================

export function validateNamespaceUniqueness(contract: ContractLike, ctx: z.RefinementCtx): void {
    const servers = contract.mcp_servers;
    if (!servers) return;
    const seen = new Map<string, number>();
    servers.forEach((server, index) => {
        const prior = seen.get(server.namespace);
        if (prior !== undefined) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['mcp_servers', index, 'namespace'],
                message: `namespace '${server.namespace}' is already declared by mcp_servers[${prior}].`,
            });
        } else {
            seen.set(server.namespace, index);
        }
    });
}

// ============================================================================
// VALIDATOR 3 — Namespace does not collide with an entity name
// ============================================================================

/**
 * A namespace may not be an entity's name: the namespace is what tells `stripe:create_charge` apart
 * from `orders:create`. The rule is equality of the two names, and this is the sentence that refuses
 * it. Publish asks the equality over the document in hand; a door that writes one side alone asks it
 * by looking the stored other side up under the same name, and refuses in these words. `rename` is
 * the side the refused writer can change.
 */
export function describeNamespaceEntityCollision(name: string, rename: 'namespace' | 'entity name'): string {
    return `namespace '${name}' collides with entity '${name}'. Choose a different ${rename}.`;
}

export function validateNamespaceEntityNonCollision(contract: ContractLike, ctx: z.RefinementCtx): void {
    const servers = contract.mcp_servers;
    if (!servers) return;
    const entityNames = new Set((contract.entities ?? []).map(e => e.name));
    servers.forEach((server, index) => {
        if (entityNames.has(server.namespace)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['mcp_servers', index, 'namespace'],
                message: describeNamespaceEntityCollision(server.namespace, 'namespace'),
            });
        }
    });
}

// ============================================================================
// VALIDATOR 4 — Tool-name uniqueness within each server
// ============================================================================

export function validateToolNameUniqueness(contract: ContractLike, ctx: z.RefinementCtx): void {
    const servers = contract.mcp_servers;
    if (!servers) return;
    servers.forEach((server, serverIndex) => {
        const seen = new Map<string, number>();
        server.allowed_tools.forEach((tool, toolIndex) => {
            const prior = seen.get(tool.name);
            if (prior !== undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['mcp_servers', serverIndex, 'allowed_tools', toolIndex, 'name'],
                    message: `tool name '${tool.name}' is already declared in mcp_servers[${serverIndex}].allowed_tools[${prior}].`,
                });
            } else {
                seen.set(tool.name, toolIndex);
            }
        });
    });
}

// ============================================================================
// VALIDATOR 5 — an `mcp/<namespace>/<tool>` grant names a tool this document declares
// ============================================================================

/**
 * A grant on an external tool must name a tool the contract declares.
 *
 * Checked here ONLY when the document declares `mcp_servers`, because only then is the document's
 * set the set the publish leaves behind: a declared `mcp_servers` replaces the section, tombstoning
 * every server and tool the document leaves out, and no capability bundle contributes MCP servers.
 * A document that omits the section keeps the stored tools, which this parse cannot see; the
 * publish answers that case where it can — `McpToolPolicyRepository.create` refuses a grant whose
 * tool is not live — so a self-contained document is told early and no document is told wrong.
 */
export function validateMcpGrantReferences(contract: ContractLike, ctx: z.RefinementCtx): void {
    const servers = contract.mcp_servers;
    if (!servers || !contract.authorization) return;
    const declared = new Set(servers.flatMap((server) => server.allowed_tools.map((tool) => `${server.namespace}/${tool.name}`)));
    contract.authorization.forEach((entry, entryIndex) => {
        entry.grants.forEach((grant, grantIndex) => {
            const tool = mcpToolOf(grant.on);
            if (tool === undefined) return;
            const unresolved = new CrossRootReferenceCollector();
            unresolved.require(
                `authorization[${entryIndex}].grants[${grantIndex}].on`,
                `${tool.namespace}/${tool.tool}`,
                'mcp_servers[].allowed_tools',
                declared,
                `role '${entry.role}', grant on '${grant.on}'`,
            );
            for (const message of unresolved.messages) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['authorization', entryIndex, 'grants', grantIndex, 'on'], message });
            }
        });
    });
}

// ============================================================================
// A reference argument names an entity and a field it can send (ADR-0152 D5)
// ============================================================================

/** What {@link mcpToolInputReferenceViolations} reads: a parsed document, or a stored contract's shape. */
export interface McpToolInputReferenceShape {
    readonly entities: ReadonlyArray<{
        readonly name: string;
        readonly fields?: ReadonlyArray<{ readonly name: string; readonly type: string }>;
    }>;
    readonly mcp_servers?: ReadonlyArray<{
        readonly namespace: string;
        readonly allowed_tools: ReadonlyArray<{
            readonly name: string;
            readonly inputs?: ReadonlyArray<{ readonly name: string; readonly references?: string; readonly send?: string }>;
        }>;
    }>;
}

/**
 * Every `reference` argument whose `references` names no entity of `contract`, or whose `send`
 * names no field of it or a reference field — collected, not thrown. It names another declaration,
 * so a publish judges it over the contract as STORED (`effectiveContractRefusals`, contract-service)
 * and `validateContract` defers it there, as it defers an entity field's `references`: a fragment
 * that publishes only `mcp_servers` names entities only storage declares.
 */
export function mcpToolInputReferenceViolations(contract: McpToolInputReferenceShape): string[] {
    const entities = new Map(contract.entities.map((entity) => [entity.name, entity] as const));
    return (contract.mcp_servers ?? []).flatMap((server, serverIndex) =>
        server.allowed_tools.flatMap((tool, toolIndex) =>
            (tool.inputs ?? []).flatMap((input, inputIndex) => {
                const { references, send } = input;
                if (references === undefined || send === undefined) return [];
                const at = `mcp_servers[${serverIndex}].allowed_tools[${toolIndex}].inputs[${inputIndex}]`;
                return referenceInputRefusals({ name: input.name, references, send }, entities)
                    .map((refusal) => `${at}.${refusal.key}: '${server.namespace}.${tool.name}': ${refusal.message}`);
            }),
        ),
    );
}

/**
 * Every way one `reference` argument's `references` and `send` fail to name an entity and a sendable
 * field of it, against an entity catalog — the publish's document or the stored one, so both doors
 * refuse with one rule.
 */
export function referenceInputRefusals(
    input: { readonly name: string; readonly references: string; readonly send: string },
    entities: ReadonlyMap<string, { readonly fields?: ReadonlyArray<{ readonly name: string; readonly type: string }> }>,
): ReadonlyArray<{ readonly key: 'references' | 'send'; readonly message: string }> {
    const entity = entities.get(input.references);
    if (entity === undefined) {
        return [{ key: 'references', message: `argument '${input.name}' references the entity '${input.references}', which the contract does not declare` }];
    }
    const field = (entity.fields ?? []).find((f) => f.name === input.send);
    if (field === undefined) {
        return [{ key: 'send', message: `argument '${input.name}' sends '${input.references}.${input.send}', which is not a field of '${input.references}'` }];
    }
    if (has(field.type) && get(field.type).meta.referential) {
        return [{ key: 'send', message: `argument '${input.name}' sends '${input.references}.${input.send}', a ${field.type} — a Zarel id the external server has no relationship to; send a field that holds the external value` }];
    }
    return [];
}

// ============================================================================
// COMBINED ENTRY POINT
// ============================================================================

export function validateMcpServersContract(contract: ContractLike, ctx: z.RefinementCtx): void {
    validateTransportUrl(contract, ctx);
    validateNamespaceUniqueness(contract, ctx);
    validateNamespaceEntityNonCollision(contract, ctx);
    validateToolNameUniqueness(contract, ctx);
    validateMcpGrantReferences(contract, ctx);
}
