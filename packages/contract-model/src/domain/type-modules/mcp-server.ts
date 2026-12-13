// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Runtime types for external MCP server declarations.
 *
 * These are the flattened, immutable shapes that live on `TenantContract`
 * after the YAML has been parsed and loaded from the database. The parser
 * input/output types live in `parser/mcp-server-schemas.ts`; the runtime
 * types in this file use branded strings, `readonly` modifiers, and
 * `ReadonlyArray`.
 */

import type { ApprovedBy } from '../../parser/approval-schemas.js';
import type { McpServerAuth, McpToolInputType, McpToolOutputType } from '../../parser/mcp-server-schemas.js';
import type { LocalizedContent } from '../types/localized-content.js';
import type { CallBinding, FieldBinding } from '../types/binding.js';
import type { PreconditionOp } from '../types/actions-and-process-model.js';

// ============================================================================
// BRANDS
// ============================================================================

export type McpServerNamespace = string & { readonly __brand: 'McpServerNamespace' };

// ============================================================================
// ENUMS (mirror Zod schema values)
// ============================================================================

export type McpServerTransport = 'http' | 'stdio';

export type McpTrustLevel = 'trusted' | 'advisory' | 'untrusted';

// ============================================================================
// NESTED SHAPES
// ============================================================================

/**
 * Whom the calls run as, and how the runtime authenticates (ADR-0152 D1): one of the pairs the
 * parser's table admits, so narrowing on `as` narrows `type`, with the fields only a person-run form
 * reads (`scopes`, and `registration` for `authorization_code`, D2). The credential is not named here:
 * for `as: tenant` it is the tenant's secret for this namespace, for `as: person` each person's
 * delegation.
 */
export type McpServerAuthRuntime = Readonly<McpServerAuth>;

/** The action precondition's fields and nothing else (`McpToolPreconditionSchema` is its strict form). */
export interface McpToolPreconditionRuntime {
    readonly op: PreconditionOp;
    readonly entity: string;
    readonly scope?: 'owner' | 'any';
}

export interface McpServerRetryRuntime {
    readonly max_attempts: number;
    readonly backoff_ms: number;
}

// ============================================================================
// TOOL DECLARATION
// ============================================================================

export interface McpToolDeclarationRuntime {
    readonly name: string;
    // i18n replaces description (description used to be required;
    // canonical-locale coverage now enforced at semantic-yaml-schema level).
    readonly i18n: LocalizedContent;
    /** The declared arguments, in declaration order. Empty when the tool takes none. */
    readonly inputs: ReadonlyArray<McpToolInputRuntime>;
    /** The declared members of the tool's answer, in declaration order. Empty when none is read. */
    readonly outputs: ReadonlyArray<McpToolOutputRuntime>;
    /** Who settles a call of this tool whose outcome is unknown: the roles that decide its `tool_outcome` request. */
    readonly resolve_roles?: ReadonlyArray<string>;
    readonly preconditions?: ReadonlyArray<McpToolPreconditionRuntime>;
    /** The tool's guards, judged once the gatekeeper floor has admitted a call and before it leaves. */
    readonly checks?: ReadonlyArray<McpToolCheckRuntime>;
}

/** One declared argument of an external tool. */
export interface McpToolInputRuntime {
    readonly name: string;
    /** A field type that is not referential, `json`, or `reference` (a record named, a field sent). */
    readonly type: McpToolInputType;
    readonly required: boolean;
    /** The members of an `enum` / `enum[]` argument. */
    readonly options?: ReadonlyArray<string>;
    /** A `reference` argument's entity: the model proposes the id of one of its records. */
    readonly references?: string;
    /** A `reference` argument's field: what is sent, never the record's id. */
    readonly send?: string;
    /**
     * The declared shape of the field a `reference` argument sends — `<references>.<send>`'s type and
     * options — resolved against the entity catalog by the projection that serves the call
     * (`buildMcpServerProjection`), so the server's `inputSchema` is compared with what leaves.
     * Absent on every other argument, and on a reference argument outside that projection.
     */
    readonly sends?: { readonly type: string; readonly options?: ReadonlyArray<string> };
    /** How the argument is held to the actor (ADR-0152 D5): derived (`bind`) or asserted. */
    readonly binding?: McpToolInputBinding;
    /** Its locale-aware description, from the i18n sidecar. */
    readonly i18n: LocalizedContent;
}

/** One declared member of an external tool's answer. */
export interface McpToolOutputRuntime {
    readonly name: string;
    readonly type: McpToolOutputType;
    readonly required: boolean;
    /** The members of an `enum` / `enum[]` output. */
    readonly options?: ReadonlyArray<string>;
    /** Its locale-aware description, from the i18n sidecar. */
    readonly i18n: LocalizedContent;
}

/** ADR-0106's binding forms that mean something on a call; `immutable_after_set` is refused. */
export type McpToolInputBinding =
    | Exclude<FieldBinding, { readonly immutable_after_set: true }>
    // A member of the call, not of the actor: the key a headless call's server forwards.
    | CallBinding;

/** One guard of an external tool: an entity check's fields without `on`. */
export interface McpToolCheckRuntime {
    readonly name: string;
    /** Over `args.<name>` — the call's arguments — and `actor.<member>`, who the call is for. */
    readonly expression: string;
    /** The go-ahead (`nobody` | `actor` | `others`), as an entity check's. */
    readonly approved_by?: ApprovedBy | undefined;
    readonly approvers?: number | undefined;
    readonly approval_timeout_seconds?: number | undefined;
    readonly approval_reminder_seconds?: number | undefined;
    readonly message: string;
}

// ============================================================================
// SERVER DECLARATION
// ============================================================================

export interface McpServerDeclarationRuntime {
    readonly namespace: McpServerNamespace;
    readonly transport: McpServerTransport;
    readonly url?: string;
    readonly auth: McpServerAuthRuntime;
    readonly allowed_tools: ReadonlyArray<McpToolDeclarationRuntime>;
    readonly trust_level: McpTrustLevel;
    readonly timeout_ms: number;
    readonly retry?: McpServerRetryRuntime;
    // Locale-aware server label/description (add-only — no semantic field today)
    readonly i18n: LocalizedContent;
}
