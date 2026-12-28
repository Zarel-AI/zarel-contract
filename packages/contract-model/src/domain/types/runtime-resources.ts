// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno

/**
 * THE RUNTIME RESOURCES — what a role is granted on the runtime plane that is neither a record nor an
 * individual a contract declares (ADR-0157).
 *
 * One row states a resource whole: its on-path, the verbs it admits, which of them a pseudo-role can
 * never hold and why, whether it takes a `providers` selector, and the words a surface shows for it.
 * Every mirror of the authorization vocabulary reads this table, so a new resource is a row here and
 * its door, and nothing else names it.
 *
 * A path is the one its runtime route already has. It may start with the name of a contract section
 * (`schedules/firings`, `channels/directives`): the closed table says which a path is, never its shape.
 */

/** The verbs a runtime resource may admit. */
export const RUNTIME_RESOURCE_VERBS = ['read', 'create', 'update', 'answer', 'retry', 'verify', 'assign_owner', 'import_tenant_data', 'promote_contract'] as const;
export type RuntimeResourceVerb = typeof RUNTIME_RESOURCE_VERBS[number];

/**
 * The kinds of credential the runtime credential door mounts (`/runtime/credentials/{kind}/{name}`),
 * each a resource of its own: a role that manages a payment provider's secret need not manage a model's.
 */
export const CREDENTIAL_KINDS = ['llm_service', 'embedding_service', 'mcp_server', 'payment_service', 'identity_upstream', 'channel'] as const;
export type CredentialKind = typeof CREDENTIAL_KINDS[number];

/** The credential kinds whose service names a provider, so their `update` takes a `providers` selector. */
export const PROVIDER_BOUND_CREDENTIAL_KINDS: ReadonlyArray<CredentialKind> = ['llm_service', 'embedding_service'];

export const CREDENTIALS_ROOT_PREFIX = 'credentials/' as const;

export interface RuntimeResourceVerbDeclaration {
    readonly verb: RuntimeResourceVerb;
    /** What holding the verb admits, in one sentence a surface can show. */
    readonly description: string;
    /** Why `owner` and `public` can never hold it; absent when a pseudo-role may. */
    readonly refusedToPseudoRoles?: string;
    /** The verb takes a `providers` selector, written always, as every selector is. */
    readonly takesProviders?: true;
}

export interface RuntimeResource {
    /** The on-path a grant names. */
    readonly path: string;
    readonly label: string;
    readonly verbs: ReadonlyArray<RuntimeResourceVerbDeclaration>;
    /**
     * The operational family whose items this resource is the collection of: `flows/instances` is every
     * flow's runs, `flows/instances/<flow>` one flow's. The two are matched independently, and a door
     * asks one or the other.
     */
    readonly collectionOf?: 'records' | 'flows';
}

/** What each credential kind is the credential of, as a sentence names one and as a label names them. */
const CREDENTIAL_KIND_WORDS: Readonly<Record<CredentialKind, { readonly one: string; readonly label: string }>> = {
    llm_service: { one: 'an LLM service', label: 'LLM service credentials' },
    embedding_service: { one: 'an embedding service', label: 'Embedding service credentials' },
    mcp_server: { one: 'an MCP server', label: 'MCP server credentials' },
    payment_service: { one: 'a payment service', label: 'Payment service credentials' },
    identity_upstream: { one: 'an identity upstream', label: 'Identity upstream credentials' },
    channel: { one: 'a channel', label: 'Channel credentials' },
};

const credentialResource = <K extends CredentialKind>(kind: K) => ({
    path: `${CREDENTIALS_ROOT_PREFIX}${kind}` as `${typeof CREDENTIALS_ROOT_PREFIX}${K}`,
    label: CREDENTIAL_KIND_WORDS[kind].label,
    verbs: [
        { verb: 'read', description: `Read the credential of ${CREDENTIAL_KIND_WORDS[kind].one}, masked, and what a write of one takes.` },
        {
            verb: 'update',
            description: `Set and remove the credential of ${CREDENTIAL_KIND_WORDS[kind].one}.`,
            ...(PROVIDER_BOUND_CREDENTIAL_KINDS.includes(kind) ? { takesProviders: true as const } : {}),
        },
    ],
} as const satisfies RuntimeResource);

/** The declaration, with each path and verb as the literal it is: what {@link RuntimeResourcePath} and {@link RuntimeVerbOn} are read off. */
const DECLARED = [
    {
        path: 'audit/traces',
        label: 'Traces',
        verbs: [{ verb: 'read', description: 'Read every trace, its events and its evidence bundle, refused writes included.' }],
    },
    {
        path: 'audit/refusals',
        label: 'Refused writes',
        verbs: [{
            verb: 'update',
            description: 'Mark a refused write as a case every later proposal of the contract is run against, and take the mark back.',
            refusedToPseudoRoles: 'decides what every change of the contract is judged on',
        }],
    },
    {
        path: 'audit/checkpoints',
        label: 'Chain checkpoints',
        verbs: [{ verb: 'read', description: 'Read each chain\'s signed checkpoints and their anchors, and no event.' }],
    },
    {
        path: 'audit/coverage',
        label: 'Audit coverage',
        verbs: [{ verb: 'read', description: 'Read how many of the recorded writes a chain event attests.' }],
    },
    {
        path: 'flows/instances',
        label: 'Flow runs',
        collectionOf: 'flows',
        verbs: [
            { verb: 'read', description: 'Read the runs, events and callbacks of every flow, whoever started them.' },
            {
                verb: 'answer',
                description: 'Answer a flow callback of a run the caller did not start.',
                refusedToPseudoRoles: 'resumes a run someone else started',
            },
        ],
    },
    {
        path: 'schedules/firings',
        label: 'Schedule activity',
        verbs: [{ verb: 'read', description: 'Read each schedule\'s firings, what they ran and its next slots.' }],
    },
    {
        path: 'roles/assignments',
        label: 'Role assignments',
        verbs: [{ verb: 'update', description: 'Grant, change and revoke a person\'s role.' }],
    },
    ...CREDENTIAL_KINDS.map(credentialResource),
    {
        path: 'identity/codes',
        label: 'Credential codes',
        verbs: [{
            verb: 'create',
            description: 'Issue the code that sets or resets another person\'s password.',
            refusedToPseudoRoles: 'sets another person\'s password',
        }],
    },
    {
        path: 'events/subscriptions',
        label: 'Webhook subscriptions',
        verbs: [{ verb: 'update', description: 'Create, change and remove a webhook subscription, and read a delivery\'s payload.' }],
    },
    {
        path: 'channels/bindings',
        label: 'Channel bindings',
        verbs: [{
            verb: 'verify',
            description: 'Attest that a channel account is the person it is bound to, which elevates what that account sends to that person.',
            refusedToPseudoRoles: 'attests that a channel account is a person\'s, which elevates it to that person',
        }],
    },
    {
        path: 'channels/directives',
        label: 'Channel outbox',
        verbs: [{ verb: 'read', description: 'Read what was sent, refused or left unanswered on each channel: metadata only.' }],
    },
    {
        path: 'payments/issues',
        label: 'Payment issues',
        verbs: [{ verb: 'read', description: 'Read what payments left unsettled: metadata only.' }],
    },
    {
        path: 'payments/transactions',
        label: 'Payment transactions',
        verbs: [{ verb: 'retry', description: 'Run again an outcome the write floor refused on a charge the provider settled.' }],
    },
    {
        path: 'records',
        label: 'Records of every entity',
        collectionOf: 'records',
        verbs: [{
            verb: 'assign_owner',
            description: 'Create a record of any entity owned by someone else, as a restore or a seed does.',
            refusedToPseudoRoles: 'names another record owner',
        }],
    },
    {
        // What has no resource narrower than the tenant (decision 2): an operation on the tenant as a whole.
        path: 'system',
        label: 'The tenant as a whole',
        verbs: [
            {
                verb: 'import_tenant_data',
                description: 'Import a snapshot of the tenant\'s data; each record and role assignment it carries is still judged by its own door.',
                refusedToPseudoRoles: 'empties or restores the whole tenant',
            },
            {
                verb: 'promote_contract',
                description: 'Ask for the attested contract of a tenant that granted this one a copy, to publish it on this tenant.',
            },
        ],
    },
] as const satisfies ReadonlyArray<RuntimeResource>;

export const RUNTIME_RESOURCES: ReadonlyArray<RuntimeResource> = Object.freeze(DECLARED);

type DeclaredRuntimeResource = typeof DECLARED[number];

/** The on-path of a declared runtime resource. */
export type RuntimeResourcePath = DeclaredRuntimeResource['path'];

/** The verbs the resource at `P` declares, and no other: a door that asks for one it does not declare does not compile. */
export type RuntimeVerbOn<P extends RuntimeResourcePath> = DeclaredRuntimeResource extends infer R
    ? R extends { readonly path: infer Q; readonly verbs: ReadonlyArray<{ readonly verb: infer V }> }
        ? P extends Q ? V : never
        : never
    : never;

/**
 * One runtime authority: a verb on the resource that declares it. What a door asks for, what a verdict is
 * decided on and what an enforcement point names.
 */
export type RuntimeAuthority = { readonly [P in RuntimeResourcePath]: { readonly resource: P; readonly verb: RuntimeVerbOn<P> } }[RuntimeResourcePath];

/**
 * The one refusal of an operation whose caller does not hold the grant it is decided by: the code every door
 * answers and every verdict gives as its reason. Which grant is the verdict's subject and the sentence beside the code.
 */
export const GRANT_REQUIRED = 'grant_required' as const;

const BY_PATH: ReadonlyMap<string, RuntimeResource> = new Map(RUNTIME_RESOURCES.map((resource) => [resource.path, resource]));

/**
 * The family a grant of this collection's verbs may be written on ONE item of, or `undefined` when the
 * collection's own node is the only one a grant names (decision 4: the item grain is built for flows).
 */
export function itemGrantKindOf(resourcePath: string): 'flows' | undefined {
    return BY_PATH.get(resourcePath)?.collectionOf === 'flows' ? 'flows' : undefined;
}

/**
 * The sentence beside {@link GRANT_REQUIRED}: the verb and the on-path a role must be granted for the
 * operation to run. Where a grant on one item holds too it says so by the path's shape, and never names
 * the item: a refusal tells nothing of what the operation was on.
 */
export function grantRequiredMessage(authority: { readonly resource: string; readonly verb: string }): string {
    const held = `'${authority.verb}' on '${authority.resource}'`;
    return itemGrantKindOf(authority.resource) !== undefined
        ? `This operation requires a grant of ${held}, or on the one item it is on ('${authority.resource}/<name>').`
        : `This operation requires a grant of ${held}.`;
}

/** The runtime resource an on-path names, or `undefined` when it names none. */
export function runtimeResourceOf(onPath: string): RuntimeResource | undefined {
    return BY_PATH.get(onPath);
}

/** What `verb` is on the resource `onPath` names, or `undefined` when the resource does not admit it. */
export function runtimeVerbOf(onPath: string, verb: string): RuntimeResourceVerbDeclaration | undefined {
    return BY_PATH.get(onPath)?.verbs.find((declared) => declared.verb === verb);
}

/**
 * Where each action the `system` root used to hold went: the on-path and verb a grant of it is now
 * written as. Read by the parser alone, to answer a retired spelling with its successor
 * ({@link retiredSystemActionGuidance}).
 */
export const RETIRED_SYSTEM_ACTIONS: Readonly<Record<string, string>> = Object.freeze({
    view_traces: '`read` on `audit/traces`',
    mark_refused_writes: '`update` on `audit/refusals`',
    read_checkpoints: '`read` on `audit/checkpoints`',
    read_coverage: '`read` on `audit/coverage`',
    view_flows: '`read` on `flows/instances` (every flow) or `flows/instances/<flow>`',
    answer_flow_callbacks: '`answer` on `flows/instances` (every flow) or `flows/instances/<flow>`',
    view_schedules: '`read` on `schedules/firings`',
    manage_role_assignments: '`update` on `roles/assignments`',
    manage_credentials: '`read` and `update` on `credentials/<kind>`, one grant per kind of credential',
    issue_credential_codes: '`create` on `identity/codes`',
    manage_webhooks: '`update` on `events/subscriptions`',
    view_channel_directives: '`read` on `channels/directives`',
    view_payment_issues: '`read` on `payments/issues`',
    retry_payment_outcome: '`retry` on `payments/transactions`',
    erase_subject: '`erase` on `records/<entity>`, the data subject entity',
    verify_channel_binding: '`verify` on `channels/bindings`',
    assign_record_owner: '`assign_owner` on `records`',
    manage_mcp_server: '`update` on the `mcp_servers` section',
    edit_persona: '`update` on the `treatment` section',
});

/** The actions the `system` root named that no door ever enforced: a grant of one granted nothing, so it has no successor. */
export const NEVER_ENFORCED_SYSTEM_ACTIONS: ReadonlyArray<string> = Object.freeze(['manage_plugins', 'manage_ip_allowlist', 'manage_credit_topups', 'manage_sso']);

/**
 * What a grant of `action` on `system` is told when the action is one the root no longer holds: where it
 * went, or that nothing ever enforced it. `undefined` for any other action, which the closed vocabulary
 * of the resource answers.
 */
export function retiredSystemActionGuidance(action: string): string | undefined {
    const successor = Object.prototype.hasOwnProperty.call(RETIRED_SYSTEM_ACTIONS, action) ? RETIRED_SYSTEM_ACTIONS[action] : undefined;
    if (successor !== undefined) return `'${action}' is no action of 'system' (ADR-0157): grant ${successor}.`;
    if (NEVER_ENFORCED_SYSTEM_ACTIONS.includes(action)) return `'${action}' is no action of 'system' (ADR-0157): no door ever enforced it, so a grant of it granted nothing. Delete the statement.`;
    return undefined;
}
