// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Zod schemas for the `mcp_servers` block.
 *
 * Tenants declare third-party MCP servers in YAML; the runtime invokes their
 * tools alongside native entity tools. Cross-field validation (namespace
 * uniqueness, entity non-collision, tool-name uniqueness) lives in
 * `mcp-server-validators.ts` and is wired into the top-level `superRefine`
 * block on `SystemContractSchema` in `contract-schema.ts`.
 */

import { z } from 'zod';
import { ACTOR_BASE } from '@zarel-ai/expression-core';
import { CALL_BINDING_SOURCES, SUPPORTED_BINDING_SOURCES } from '../domain/types/binding.js';
import type { McpToolInputBinding } from '../domain/type-modules/mcp-server.js';
import { modelDirected } from '../schemas/text-kind.js';
import { uniqueNames } from '../schemas/unique-names.js';
import { FIELD_TYPE_DEFINITIONS } from '../field-types/index.js';
import { PreconditionRuleSchema } from './actions-and-process-model-schemas.js';
import { AssertKindSchema, GUARD_FIELDS, refineGuard } from './entity-schemas.js';
import { EntityNameSchema, FieldNameSchema, SlugSchema } from './common.js';
import { RoleNameSchema } from './reserved-roles.js';

// ============================================================================
// PRIMITIVE SUB-SCHEMAS
// ============================================================================

/**
 * The ONE namespace rule. `contract-api` imports this schema to judge the same column at its REST
 * doors, so it states what every other authority on the column states — the slug
 * pattern and `VARCHAR(32)` — and nothing more. It carried a `.min(2)` that no requirement, DDL
 * CHECK or published document stated, and a `.trim()` the REST doors cannot share, because they
 * store the raw value they judged. Each made a namespace one door writes and the other refuses.
 */
export const McpServerNamespaceSchema = z
    .string()
    .max(32)
    .regex(
        /^[a-z][a-z0-9_]*$/,
        // No leading field name: the REST doors prefix the path themselves (`namespace: …`).
        'must be a slug (lowercase letters, digits, underscores, starting with a letter)',
    )
    // A namespace is stored as `contract."semantics/labels".element_name`, and that column's
    // CHECK refuses `__` — so a namespace carrying it could be declared and never
    // labelled. This is the ONE place it is refused: the REST create door imports this
    // schema rather than keeping a copy, so tightening it here tightens both doors at once, and the
    // length and trimming the two used to differ on are gone with the copy.
    .refine(s => !s.includes('__'), {
        // No leading field name either, for the same reason as the regex message above.
        message: 'must not contain "__" (reserved for state-transition encoding in contract."semantics/labels")',
    })
    // Published as `ContractSlug`, which refuses a trailing `_` too: a namespace is no
    // sub_name segment, but one identifier rule is the contract API's, and a door that accepted
    // what its published rule refuses is the drift `published-slug-rules-match-their-authority` holds.
    .refine(s => !s.endsWith('_'), {
        message: 'must not end with "_" (the contract identifier rule, ContractSlug)',
    });

export const McpServerTransportSchema = z.enum(['http', 'stdio']);

export const McpTrustLevelSchema = z.enum(['trusted', 'advisory', 'untrusted']);

// ============================================================================
// AUTH
// ============================================================================

/**
 * WHOM a call runs as, and the auth types each admits (ADR-0152 D1): one table. The REST door
 * (`contract-api`'s write shapes) holds its own vocabularies as tables TOTAL over `McpAuthAs` and
 * `McpAuthType`, and judges a body's pair by {@link mcpAuthPairRefusal}; the publish schema is one arm
 * per `as` ({@link McpServerAuthSchema}), so the published JSON Schema states the pairs too; the DDL CHECKs
 * `chk_mcp_servers_auth_as`, `chk_mcp_servers_auth_type` and `chk_mcp_servers_auth_pair` are held to
 * it by data-access's `mcp-auth-vocabulary-matches-the-ddl`.
 *
 * - `tenant` is one shared principal, the tenant's own credential: `bearer`.
 * - `person` is a per-person delegation (ADR-0152 D2, D3): `authorization_code`, where the person
 *   connects once to the third party's authorization server, or `token_exchange`, where the runtime
 *   trades a subject token the tenant's issuer mints. A person-run call is refused `no_person` when
 *   the actor is not a person who signs in, and `delegation_missing` when that person holds no
 *   delegation (D4).
 */
export const MCP_AUTH_TYPES_BY_AS = {
    tenant: ['bearer'],
    person: ['authorization_code', 'token_exchange'],
} as const satisfies Readonly<Record<string, readonly [string, ...string[]]>>;

export type McpAuthAs = keyof typeof MCP_AUTH_TYPES_BY_AS;
export type McpAuthType = typeof MCP_AUTH_TYPES_BY_AS[McpAuthAs][number];

export const MCP_AUTH_AS_VALUES = Object.keys(MCP_AUTH_TYPES_BY_AS) as [McpAuthAs, ...McpAuthAs[]];

/**
 * Why `type` is not one `as` admits, or `null` when it is: the REST door's pair judgement. The
 * publish schema holds the same pairs as one arm per `as` ({@link McpServerAuthSchema}); both read
 * {@link MCP_AUTH_TYPES_BY_AS}, so the two cannot admit different pairs, though each words its own
 * refusal.
 */
export function mcpAuthPairRefusal(as: McpAuthAs, type: McpAuthType): string | null {
    const admitted: ReadonlyArray<McpAuthType> = MCP_AUTH_TYPES_BY_AS[as];
    if (admitted.includes(type)) return null;
    return `auth type '${type}' is not one a server run as '${as}' takes: ${admitted.map((t) => `'${t}'`).join(' or ')}`;
}

/**
 * How the runtime authenticates to the server, and whom its calls run as. `as` is REQUIRED and
 * nothing defaults it, so a shared principal is a line of the contract a reviewer reads (ADR-0152
 * D1); `type` is one that `as` admits ({@link MCP_AUTH_TYPES_BY_AS}).
 *
 * **The declaration carries no reference to the credential.** For `as: tenant` it is the tenant's
 * secret described below; for `as: person` it is each person's delegation, never a tenant secret
 * (ADR-0152 D4). It used to name an
 * environment variable (`ref: ZAREL_EXT_MCP_…`) that the runtime read from its OWN environment and
 * sent to the URL the same declaration names. An environment is the process's, not a tenant's, so
 * any tenant's contract could name a variable provisioned for another tenant, point `url` at its
 * own host and receive that tenant's token. A tenant-run server's credential is now the tenant's
 * own secret, stored in `runtime.secrets` under this declaration's `namespace` (kind `mcp_server`)
 * and bound to the URL origin it was written for: there is nothing left in a contract that can point
 * at someone else's.
 */
/**
 * How a person-run `authorization_code` server knows the runtime as a client (ADR-0152 D2), declared
 * and never defaulted:
 *
 * - `metadata_document`: the client id is an HTTPS URL on the tenant's runtime host, serving the
 *   tenant's client metadata document for this namespace — the form the MCP authorization
 *   specification recommends. Nothing is stored for it.
 * - `pre_registered`: the client id and its secret were issued by the authorization server, and are
 *   stored through the credential route, bound to that server's issuer.
 *
 * Dynamic client registration is not offered: revision 2026-07-28 deprecates it.
 */
export const MCP_CLIENT_REGISTRATIONS = ['metadata_document', 'pre_registered'] as const;

export type McpClientRegistration = typeof MCP_CLIENT_REGISTRATIONS[number];

/**
 * The OAuth scopes a person-run server's token is asked for (ADR-0152 D2, D3), each an RFC 6749 §3.3
 * scope token: printable ASCII with no space, quote or backslash. Absent, the authorization server's
 * default scope is asked for. At most 32, unique.
 */
export const McpAuthScopesSchema = z.array(
    z.string().min(1).max(128).regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/, 'must be an OAuth scope token (printable ASCII, no space, quote or backslash)'),
).min(1).max(32).refine((scopes) => new Set(scopes).size === scopes.length, 'scopes must be unique');

export const McpServerAuthSchema = z.discriminatedUnion('as', [
    z.object({ as: z.literal('tenant'), type: z.enum(MCP_AUTH_TYPES_BY_AS.tenant) }).strict(),
    // A person-run server: one arm per type, because only `authorization_code` declares how the
    // runtime is registered as its client.
    z.discriminatedUnion('type', [
        z.object({
            as: z.literal('person'),
            type: z.literal('authorization_code'),
            registration: z.enum(MCP_CLIENT_REGISTRATIONS),
            scopes: McpAuthScopesSchema.optional(),
        }).strict(),
        z.object({ as: z.literal('person'), type: z.literal('token_exchange'), scopes: McpAuthScopesSchema.optional() }).strict(),
    ]),
], {
    // A missing or unknown `as` is answered with the vocabulary, not zod's bare "invalid discriminator".
    error: (issue) => (issue.code === 'invalid_union'
        ? `auth.as must be one of ${MCP_AUTH_AS_VALUES.map((v) => `'${v}'`).join(', ')}, and is required: nothing defaults whom a server's calls run as`
        : undefined),
});

/**
 * A declaration's `auth` as its four columns store it (`auth_as`, `auth_type`, `auth_registration`,
 * `auth_scopes`, `contract."mcp_servers"`), and back: the ONE mapping the import, the export and the
 * runtime loader share, so none of them can drop a field another writes.
 */
export interface McpServerAuthColumns {
    readonly auth_as: McpAuthAs;
    readonly auth_type: McpAuthType;
    readonly auth_registration: McpClientRegistration | null;
    readonly auth_scopes: readonly string[] | null;
}

export function mcpServerAuthColumns(auth: McpServerAuth): McpServerAuthColumns {
    return {
        auth_as: auth.as,
        auth_type: auth.type,
        auth_registration: auth.as === 'person' && auth.type === 'authorization_code' ? auth.registration : null,
        auth_scopes: auth.as === 'person' && auth.scopes !== undefined ? auth.scopes : null,
    };
}

/**
 * The declaration's `auth` from its stored columns. The DDL's CHECKs hold the same pairs and
 * presences, so a row read here is one the publish schema admits; a row that is not (a
 * hand-written one) is refused by the throw, never read as another form.
 */
export function mcpServerAuthOf(columns: McpServerAuthColumns): McpServerAuth {
    const scopes = columns.auth_scopes === null ? {} : { scopes: [...columns.auth_scopes] };
    if (columns.auth_as === 'tenant' && columns.auth_type === 'bearer') return { as: 'tenant', type: 'bearer' };
    if (columns.auth_as === 'person' && columns.auth_type === 'token_exchange') return { as: 'person', type: 'token_exchange', ...scopes };
    if (columns.auth_as === 'person' && columns.auth_type === 'authorization_code' && columns.auth_registration !== null) {
        return { as: 'person', type: 'authorization_code', registration: columns.auth_registration, ...scopes };
    }
    throw new Error(`an MCP server's stored auth (${columns.auth_as}, ${columns.auth_type}, ${columns.auth_registration ?? 'no registration'}) is not one the contract admits`);
}

/** Every pair the table admits, one per `as`: what the arms above must accept, and nothing more. */
export type McpAuthPair = { [A in McpAuthAs]: { as: A; type: typeof MCP_AUTH_TYPES_BY_AS[A][number] } }[McpAuthAs];
/** A declaration's whole `auth`: its pair, and the fields only a person-run form reads. */
export type McpServerAuth = z.output<typeof McpServerAuthSchema>;
type PairOf<T> = T extends { readonly as: infer A; readonly type: infer Y } ? { as: A; type: Y } : never;
// An `as` added to the table without its arm, or an arm the table does not hold, fails to build here.
const MCP_AUTH_ARMS_ARE_THE_TABLE: [PairOf<McpServerAuth>] extends [McpAuthPair]
    ? [McpAuthPair] extends [PairOf<McpServerAuth>] ? true : never : never = true;
void MCP_AUTH_ARMS_ARE_THE_TABLE;

// ============================================================================
// PRECONDITIONS (mirror the native Action shape — see
// `actions-and-process-model-schemas.ts`)
// ============================================================================

// The native action's precondition, closed: an external tool is adapted into an
// `ActionDefinitionRuntime` before `evaluateGatekeeper` judges it, so the precondition is the SAME shape — its closed operator
// set and its entity slug included. The precondition engine refuses any other operator at every
// call, so anything looser could only publish a tool that fails closed on every invocation.
export const McpToolPreconditionSchema = PreconditionRuleSchema.strict();

// ============================================================================
// TOOL DECLARATION
// ============================================================================

// NO `__` refusal here, deliberately — unlike the namespace above. A tool name reaches
// `contract."semantics/labels"` only as the `sub_name` of an `mcp_allowed_tool` element, stored
// undelimited, and the runtime joins it to its namespace with `.` and `:`. Nothing splits it on `__`.
export const McpToolNameSchema = z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[a-z][a-z0-9_]*$/, 'tool name must be a slug');

// `description` is semantic content and now lives in the
// sibling `*.i18n.<locale>.yaml` file (under `mcp_servers.<ns>.allowed_tools`).
// The field stays declared here as OPTIONAL for transitional un-split
// fixtures; the importer prefers the merged-i18n value when present. The
// schema remains `.strict()` so unknown keys (`label`, etc.) still fail
// parse.
/**
 * A tool's GUARD: the entity check's own fields — `expression`, its go-ahead, `message` — and nothing else. No `on`, because a tool is
 * called, not created or updated; no `details`. The expression reads the call's arguments as
 * `args.<name>` and nothing else (the `mcp_tool.check` expression site).
 */
export const McpToolCheckSchema = z.object({
    name: SlugSchema,
    ...GUARD_FIELDS,
}).strict().superRefine(refineGuard);

/**
 * A tool's guard list: at most 20, unique by name, because a guard's name is what a confirmation
 * token binds and what the evidence names. The publish door and the granular door both judge with
 * this one schema.
 */
export const McpToolChecksSchema = uniqueNames(z.array(McpToolCheckSchema).max(20), 'check', 'within the tool');

/**
 * The opaque argument type: a JSON value the runtime validates as JSON and passes through. A guard
 * cannot read one (`args.<name>` of a `json` input is refused at publish), because nothing declares
 * what is inside it.
 */
export const MCP_TOOL_OPAQUE_INPUT_TYPE = 'json' as const;

/**
 * The record-naming argument (ADR-0152 D5): the model proposes the id of a record of the entity
 * `references` names, the runtime reads it under the ACTOR's own read scope, and what is sent is that
 * record's `send` field — never the Zarel id, which an external system has no relationship to. A
 * missing id and another owner's id are refused alike.
 */
export const MCP_TOOL_REFERENCE_INPUT_TYPE = 'reference' as const;

/**
 * The types an argument may declare: the field-type vocabulary, so `args.<name>` is typed by the same
 * algebra as a field (a `currency` argument is a coded amount), minus the referential types — whose
 * value is a Zarel record id an external system has no relationship to — plus
 * {@link MCP_TOOL_OPAQUE_INPUT_TYPE} and {@link MCP_TOOL_REFERENCE_INPUT_TYPE}, which names a record
 * and sends one of its fields. Derived, never listed.
 */
export const MCP_TOOL_INPUT_TYPES = [
    ...FIELD_TYPE_DEFINITIONS.filter((d) => !d.referential).map((d) => d.name),
    MCP_TOOL_OPAQUE_INPUT_TYPE,
    MCP_TOOL_REFERENCE_INPUT_TYPE,
] as const;

export type McpToolInputType = typeof MCP_TOOL_INPUT_TYPES[number];

/** The roots of `mcp_tool.input_assert` besides the tool's arguments, which no argument may shadow. */
const RESERVED_INPUT_NAMES: ReadonlySet<string> = new Set([ACTOR_BASE, 'value']);

/** The types whose members the declaration names (`options`), as an entity field's do. */
const CLOSED_SET_INPUT_TYPES: ReadonlySet<string> = new Set(['enum', 'enum[]']);

/**
 * How an argument is held to the actor (ADR-0152 D5), in ADR-0106's two forms that mean something on
 * a call: `bind: actor.<member>` derives it, and `assert: <rule>` holds what the model proposed to a
 * rule over `value`, `actor.<member>` and `<referenceInput>.<field>`. `immutable_after_set` is
 * refused: a call has no stored value for it to hold.
 */
export const McpToolInputBindingSchema = z.discriminatedUnion('kind', [
    // A member of the actor, or of the call: only a tool's input may bind the call's, so a record field's
    // `bind` source list stays the actor's alone.
    z.object({ kind: z.literal('bind'), from: z.enum([...SUPPORTED_BINDING_SOURCES, ...CALL_BINDING_SOURCES]) }).strict(),
    AssertKindSchema,
], {
    // Directed only at the form a call cannot take; every other mistake keeps the arm's own message.
    error: (issue) => (typeof issue.input === 'object' && issue.input !== null && 'kind' in issue.input && issue.input.kind === 'immutable'
        ? 'an argument cannot be immutable: a call has no stored value for it to hold — bind it or assert it'
        : undefined),
}).transform((b): McpToolInputBinding => (b.kind === 'bind' ? { bind: b.from } : { assert: b.rule }));

/** A tool input's parsed binding as a contract writes it: the block naming its kind. */
export type McpToolInputBindingWritten =
    | { readonly kind: 'bind'; readonly from: Extract<McpToolInputBinding, { readonly bind: string }>['bind'] }
    | { readonly kind: 'assert'; readonly rule: string };

export function mcpToolInputBindingAsWritten(b: McpToolInputBinding): McpToolInputBindingWritten {
    return 'bind' in b ? { kind: 'bind', from: b.bind } : { kind: 'assert', rule: b.assert };
}

/**
 * One argument of an external tool, declared by the contract. A call carries exactly the
 * declared arguments — an undeclared one is refused before the floor — and the server's advertised
 * `inputSchema` is compared with these on connect. Its `description` is semantic content and lives
 * in the i18n sidecar (`mcp_servers.<ns>.allowed_tools.<tool>.inputs.<name>.description`).
 *
 * A `reference` argument names its entity (`references`) and the field it sends (`send`), both
 * required and on it alone; that they resolve is the contract-wide check's
 * (`mcpToolInputReferenceViolations`, over the contract as stored). A `bind` argument is derived from the actor, so it is left out
 * of what the model is shown, and a value the model proposes for it is refused: it binds a string
 * source and is declared `string`.
 */
export const McpToolInputSchema = z.object({
    name: FieldNameSchema,
    type: z.enum(MCP_TOOL_INPUT_TYPES),
    required: z.boolean().optional().default(false),
    options: z.array(z.string().min(1)).min(1).optional(),
    references: EntityNameSchema.optional(),
    send: FieldNameSchema.optional(),
    binding: McpToolInputBindingSchema.optional(),
}).strict().superRefine((input, ctx) => {
    // The roots an argument's `assert` reads besides the arguments: `actor` (who the call is for) and
    // `value` (the argument asserted on). An argument of either name would be read as that root
    // in an assert, and as itself in `args`.
    if (RESERVED_INPUT_NAMES.has(input.name)) {
        ctx.addIssue({ code: 'custom', path: ['name'], message: `an argument cannot be named '${input.name}': it is a root a tool's assert reads ('${ACTOR_BASE}.<member>', 'value')` });
    }
    const closed = CLOSED_SET_INPUT_TYPES.has(input.type);
    if (closed && input.options === undefined) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: `an ${input.type} argument must declare its options` });
    }
    if (!closed && input.options !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: `only an enum or enum[] argument declares options, not a ${input.type} one` });
    }
    const reference = input.type === MCP_TOOL_REFERENCE_INPUT_TYPE;
    for (const key of ['references', 'send'] as const) {
        if (reference && input[key] === undefined) {
            ctx.addIssue({ code: 'custom', path: [key], message: `a reference argument must declare '${key}'` });
        }
        if (!reference && input[key] !== undefined) {
            ctx.addIssue({ code: 'custom', path: [key], message: `only a reference argument declares '${key}', not a ${input.type} one` });
        }
    }
    if (input.binding !== undefined && 'bind' in input.binding && input.type !== 'string') {
        ctx.addIssue({
            code: 'custom',
            path: ['binding', 'bind'],
            message: `an argument bound to '${input.binding.bind}' is that string, so it is declared string, not ${input.type}`,
        });
    }
});

/** A tool's arguments: unique by name, because the name is the key the call and the guards use. */
export const McpToolInputsSchema = uniqueNames(z.array(McpToolInputSchema).max(50), 'input', 'within the tool');

/** The types an output may declare: the argument types without `reference`. Derived, never listed. */
export const MCP_TOOL_OUTPUT_TYPES = [
    ...FIELD_TYPE_DEFINITIONS.filter((d) => !d.referential).map((d) => d.name),
    MCP_TOOL_OPAQUE_INPUT_TYPE,
] as const;

export type McpToolOutputType = typeof MCP_TOOL_OUTPUT_TYPES[number];

/**
 * One member of the object an external tool answers with: what a headless flow's later step
 * reads as `{{state.<output_key>.<name>}}`. Typed by the field-type vocabulary an argument is, minus
 * the referential types and `reference` (a server's answer names no Zarel record); `json` is the
 * opaque member. The server's advertised `outputSchema` is compared with these on connect, as its
 * `inputSchema` is with the arguments.
 */
export const McpToolOutputSchema = z.object({
    name: FieldNameSchema,
    type: z.enum(MCP_TOOL_OUTPUT_TYPES),
    required: z.boolean().optional().default(false),
    options: z.array(z.string().min(1)).min(1).optional(),
}).strict().superRefine((output, ctx) => {
    const closed = CLOSED_SET_INPUT_TYPES.has(output.type);
    if (closed && output.options === undefined) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: `an ${output.type} output must declare its options` });
    }
    if (!closed && output.options !== undefined) {
        ctx.addIssue({ code: 'custom', path: ['options'], message: `only an enum or enum[] output declares options, not a ${output.type} one` });
    }
});

/** A tool's outputs: unique by name, because the name is the key a later step reads. */
export const McpToolOutputsSchema = uniqueNames(z.array(McpToolOutputSchema).max(50), 'output', 'within the tool');

/** The roles that settle a call whose outcome is unknown: ONE judge, read by the publish door and the REST door. */
export const McpToolResolveRolesSchema = z.array(RoleNameSchema).min(1).max(20);

/**
 * The record preconditions a call needs. ONE judge, read by the publish door below and by the REST door
 * (`contract-api`'s write shapes).
 */
export const McpToolPreconditionsSchema = z.array(McpToolPreconditionSchema).max(10);

export const McpToolDeclarationSchema = z.object({
    name: McpToolNameSchema,
    description: modelDirected(z.string().trim().min(1).max(500).optional()),
    /** The arguments a call carries; none declared means the tool takes none. */
    inputs: McpToolInputsSchema.optional(),
    /** The members of the object the tool answers with; none declared means the answer is not read. */
    outputs: McpToolOutputsSchema.optional(),
    preconditions: McpToolPreconditionsSchema.optional(),
    checks: McpToolChecksSchema.optional(),
    /**
     * Who settles a call of this tool whose outcome is unknown: a headless step's call that may have left
     * and whose outcome nobody knows is never sent again, and only a person's word says whether it happened. The
     * roles named here decide that request (`tool_outcome`); publish requires them wherever an `external_tool`
     * capability calls the tool, and refuses the pseudo-roles, which no one holds.
     */
    resolve_roles: McpToolResolveRolesSchema.optional(),
}).strict();

// ============================================================================
// RETRY POLICY (server-level; V1 per-tool retry is out of scope)
// ============================================================================

/**
 * The ONE judge of a server's `retry`: the publish door parses a declaration with it, and
 * the REST door (`contract-api`'s write shapes) judges a body's `retry` with it and stores what it
 * PARSED — so both doors store the same blob, with its defaults applied.
 */
export const McpServerRetrySchema = z.object({
    max_attempts: z.number().int().min(0).max(5).default(0),
    backoff_ms: z.number().int().min(0).max(10_000).default(250),
}).strict();

// ============================================================================
// SERVER DECLARATION
// ============================================================================

export const McpServerDeclarationSchema = z.object({
    namespace: McpServerNamespaceSchema,
    transport: McpServerTransportSchema,
    url: z.url().max(2048).optional(),
    auth: McpServerAuthSchema,
    allowed_tools: z.array(McpToolDeclarationSchema).min(1).max(100),
    trust_level: McpTrustLevelSchema.default('untrusted'),
    timeout_ms: z.number().int().min(100).max(120_000).default(30_000),
    retry: McpServerRetrySchema.optional(),
}).strict();
/** The `retry` blob a server row stores: what {@link McpServerRetrySchema} parsed, defaults applied. */
export type McpServerRetry = z.output<typeof McpServerRetrySchema>;

export const MCP_AUTH_TYPE_VALUES = [...new Set(Object.values(MCP_AUTH_TYPES_BY_AS).flat())] as [McpAuthType, ...McpAuthType[]];
