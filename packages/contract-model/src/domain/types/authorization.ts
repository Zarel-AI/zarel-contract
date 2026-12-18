// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { declared, InfrastructureError, ownValue } from '@zarel-ai/core';
import { SLUG_PATTERN } from '../../parser/common.js';
import { grantDecidesTransition, grantOpensTransition, TRANSITION_FIELD_SEPARATOR } from '../../parser/transition-ref-schema.js';
import { isPseudoRole } from '../../parser/reserved-roles.js';
import { selectAll, type Selector } from '../../parser/selector-schema.js';
import { conditionsOfWhen, whenOfConditions } from './authorization-conditions.js';
import { liftApproved, liftFields, lowerApproved, lowerFields, selectorOfStored, storedList, type ApprovedField, type AuthoredField } from './authorization-selection.js';
import type { FlowPolicyAction } from './flow.js';
import type { LlmServicePolicyAction, ConversationScope } from './llm-service.js';

/**
 * Role-centric, path-addressed authorization.
 *
 * The authored (and projected) shape is uniform:
 *
 *   authorization:
 *     <role>:
 *       <on-path>:
 *         - <action>                              # bare grant
 *         - { <action>: { fields?, scope?, when? } }   # attenuated grant
 *
 * `<on-path>` is a resource path classified by closed-set membership
 * (see {@link classifyOnPath}). This module is the SINGLE SOURCE the 7 mirrors
 * derive from (TS / zod / DDL CHECK / OpenAPI / route-whitelist / SDK /
 * generated reference-doc): the canonical on-path roots and each root's action
 * and qualifier sets are declared here once.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Config-mutation roots (edit the contract). The on-path IS the section path.
// ─────────────────────────────────────────────────────────────────────────────

export const CONTRACT_SECTION_NAMES = [
    'metadata',
    'entities',
    'roles',
    'actions',
    'schemas',
    'capabilities',
    'flows',
    'constraints',
    'events',
    // Named cadences (`schedule.fired`): what a tenant makes happen on time.
    'schedules',
    // The `runtime` block is DISSOLVED into roots named for what each
    // one configures. `runtime` named WHEN things took effect, not WHAT they
    // configure, so it carved out nothing (entities/flows/roles take effect at
    // runtime too) and it collided with the plane (`runtime-api`) and the scope
    // qualifier (`scope: [runtime]`) inside this very section. One authorizable
    // section becomes eight, so a role can hold "edit the treatment" without
    // "edit the model catalog" — impossible under the single grant.
    'llm',
    'embeddings',
    // The tenant's payment provider accounts (`payments.services[]`).
    'payments',
    'treatment',
    // Tenant-declared channels and channel-ingress credential issuance. The
    // registry (namespaces/transports) is gone — code vocabulary now.
    // `credentials` stays a carved-out child (routing + absence rules apply):
    // it is a distinct sensitivity, not a distinct concept.
    'channels',
    'channels/credentials',
    // ADR-0151 D3 — the tenant's API keys: `read` lists them, `update` creates and revokes them.
    'api_keys',
    'mcp_servers',
    'quotas',
    'timezone',
    // How the tenant's people recover access: who may change it is a grant like any other.
    'identity',
    // The tenant's semantic plane: the labels, aliases, hints and refusal texts each locale's sidecar declares.
    // `update` writes the copy a person sees; what a deterministic decision reads is charged to its owning section.
    'labels',
    'authorization',
] as const;

export type ContractSectionName = typeof CONTRACT_SECTION_NAMES[number];

/**
 * Actions on a contract section: read it, edit it, and approve a publication that changes it.
 * `approve` needs `read` on the same section, since an approver approves what they can read, and
 * it takes no `when`: whether a publication may go live is not conditional on it.
 */
export const CONFIG_ACTIONS = ['read', 'update', 'approve'] as const;
export type ContractAuthorizationAction = typeof CONFIG_ACTIONS[number];

// ─────────────────────────────────────────────────────────────────────────────
// Operational roots (do things at runtime).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * `records/<entity>` actions. `import`/`export` are intentionally NOT authz
 * actions (dead TS-vs-zod drift, unenforced); the broader
 * `PolicyAction` dispatch type is a separate concern and keeps them.
 */
export const RECORD_AUTHORIZATION_ACTIONS = ['create', 'read', 'update', 'delete', 'list', 'assign_owner', 'sync', 'approve', 'availability'] as const;
/**
 * `assign_owner` on `records/<entity>`: the authority to create a record of that entity owned by
 * SOMEONE ELSE — an invitation shell, a request filed for a customer. A create's owner is
 * otherwise the actor, and `create` alone never states another. It composes with the entity's
 * `create` grant rather than replacing it, and takes no `fields`: there is no field to scope.
 * The tenant-wide form, for restoring or seeding every entity, is the `assign_record_owner`
 * system action.
 */
export const RECORD_OWNER_ASSIGNMENT_ACTION = 'assign_owner' as const satisfies RecordAuthorizationAction;
/**
 * `sync` on `records/<entity>`: the one write a synced entity admits, honoured by the sync door for
 * an `@api-key` identity alone (ADR-0152 D6). An event carries the record's whole state, so it takes
 * no `fields`, and no `when`, because a mirror that refused its source would diverge from it unseen.
 */
export const RECORD_SYNC_ACTION = 'sync' as const satisfies RecordAuthorizationAction;
/**
 * `approve` on `records/<entity>`: the authority to decide a held transition or check (a grant's
 * `transitions:` / `checks:` name which). It performs no operation, so no tool carries it.
 */
export const RECORD_APPROVAL_ACTION = 'approve' as const satisfies RecordAuthorizationAction;
/**
 * `availability` on `records/<entity>`: the free times of an entity whose exclusion declares `within`,
 * asked through the availability read. It is not `list`: a role may be given the free times
 * without the bookings, since the read answers intervals and never a row's fields. It names no field and
 * carries no `when`, because nothing of a row is read out; an entity with no `within` has none to grant.
 */
export const RECORD_AVAILABILITY_ACTION = 'availability' as const satisfies RecordAuthorizationAction;
/**
 * The record actions the governed path writes a row through: what no role may hold on an entity another writer
 * writes (`records.writer` other than `grants`: a restore of the data file, the sync door, its capability).
 */
export const RECORD_WRITE_ACTIONS: ReadonlySet<string> = new Set(['create', 'update', 'delete'] satisfies RecordAuthorizationAction[]);
export type RecordAuthorizationAction = typeof RECORD_AUTHORIZATION_ACTIONS[number];

/**
 * `flows/instances/<flow>` actions. ENFORCED, all three — the comment here used to say
 * "presentation-only, unenforced at runtime" and that is false:
 *   `trigger` — flow-engine's `resolveFlowIntent` refuses a trigger without it;
 *   `resume`  — `resumeActiveFlow` refuses AND clears the active flow, so a role that may
 *               trigger but not resume loses its own paused work on the next turn;
 *   `inspect` — filters the user tool catalog (tenant-context), i.e. flow VISIBILITY.
 * Closed by default per flow AND per action: an action no grant names is held by no role. The starter of a
 * conversation's run resumes it without a grant, and a person who may `trigger` a flow sees it. Editing these is
 * load-bearing, not cosmetic.
 */
export const FLOW_AUTHORIZATION_ACTIONS = ['trigger', 'resume', 'inspect'] as const satisfies readonly FlowPolicyAction[];

/** `llm/services/<name>` actions. Closed enum `{use}` (SQL USAGE). */
export const LLM_SERVICE_AUTHORIZATION_ACTIONS = ['use'] as const satisfies readonly LlmServicePolicyAction[];

/**
 * `channels/<name>` actions. Closed enum `{use}`, the SAME
 * verb as llm-services and for the same reason (SQL `USAGE` — consume), NOT a
 * new synonym added to a closed set.
 *
 * The statement is "role R may be exercised through channel C", and it REPLACES
 * `channels[].ceiling`: the elevation clamp is now `{ r ∈ boundRoles : r holds
 * this grant on the channel }`, the same set the field produced, expressed on
 * the tenant's own declaration instead of on a row the product may own.
 *
 * Two properties of this root that no other one has, kept here because they are
 * what a reader gets wrong:
 *
 *  - **The on-path is the ITEM path** (`channels/desk`), not a derived namespace
 *    like `records/<entity>`. `entities` needs a separate operational root
 *    because its operational subject is an individual nobody declared, and the
 *    same is true of flows (flow executions are not declared
 *    individuals). A channel IS the declared individual, so this is the
 *    `llm/services/<name>` case. The one path that could be ambiguous —
 *    the config section `channels/credentials` — cannot collide, because
 *    `credentials` is a RESERVED channel name (`ChannelNameSchema`, and
 *    `chk_channel_name_reserved` in the DDL). {@link classifyOnPath} tests
 *    config membership first regardless, so the config section always wins.
 *  - **Absence removes the role, it does not deny the request.** Every other
 *    family evaluates as a gate; this one evaluates as an intersection during
 *    role resolution. `public` is unaffected — it is a pseudo-role, absent from
 *    `roles[]`, so it holds no grants and is preserved unconditionally.
 */
export const CHANNEL_AUTHORIZATION_ACTIONS = ['use'] as const;
export type ChannelAuthorizationAction = typeof CHANNEL_AUTHORIZATION_ACTIONS[number];

/**
 * `mcp/<namespace>/<tool>` actions. Closed enum `{execute, approve}` — `approve` decides the approval a tool's own `checks` hold a call for, every check of it (the family has no qualifier); `execute`: the verb `authorization.md` §3 held
 * in reserve for actions, and an external tool IS one — it reaches the model as an action
 * synthesized from its declaration. Not `use`: that verb consumes a resource, and a tool call is
 * an operation with effects on someone else's system.
 *
 * The on-path is the ITEM path, like `llm/services/<name>`: a tool is an individual the contract
 * declares under `mcp_servers[].allowed_tools[]`, named by its server's namespace and its own name.
 * It is the one operational root with TWO name segments, and there is no namespace-wide form
 * (`mcp/<namespace>`): a tool a server gains later is granted to nobody until a grant names it.
 */
export const MCP_AUTHORIZATION_ACTIONS = ['execute', 'approve'] as const;
export type McpAuthorizationAction = typeof MCP_AUTHORIZATION_ACTIONS[number];

/**
 * `system` — non-CRUD, non-section runtime capability gates.
 *
 * - `view_traces`, `manage_credentials` — enforced.
 * - `view_flows` — enforced: grants FULL-scope visibility of runtime flow
 *   instances, events and callbacks. Without it a caller is owner-scoped (sees only
 *   instances whose `actor` is the caller). Parallel to `view_traces`. It reads; it
 *   answers no callback.
 * - `answer_flow_callbacks` — baseline, enforced: admits answering a flow callback of a
 *   run the caller did not start (`PATCH /runtime/flows/callbacks/{id}`), judged by the
 *   one system-action judge, and nothing else. Seeded unconditionally to the owner.
 * - `manage_role_assignments` — baseline, enforced: gates every way a tenant
 *   actor grants or revokes a role — HTTP `runtime/roles/assignments`, the MCP
 *   assign_role/revoke_role tools and a snapshot import's role assignments, all
 *   through one door. Seeded unconditionally to the owner.
 * - `import_tenant_data` — baseline, enforced: gates the tenant snapshot import.
 *   Seeded unconditionally to the owner.
 * - `read_checkpoints` — baseline, enforced: gates the published chain checkpoints
 *   (`/runtime/audit/{log}/checkpoints`). Seeded unconditionally to the owner.
 * - `read_coverage` — baseline, enforced: gates the coverage ratio
 *   (`/runtime/audit/coverage`). Seeded unconditionally to the owner.
 * - `view_channel_directives` — baseline, enforced: gates the channel egress outbox read
 *   (`/runtime/channels/directives`). Seeded unconditionally to the owner.
 * - `erase_subject` — baseline, enforced: gates the erasure of a data subject
 *   (`/runtime/subjects/{entity}/{id}/erasure`). Seeded unconditionally to the owner.
 * - `view_payment_issues` — baseline, enforced: gates the list of payment issues
 *   (`/runtime/payments/issues`). Seeded unconditionally to the owner.
 * - `retry_payment_outcome` — baseline, enforced: gates running a refused payment outcome again
 *   (`/runtime/payments/transactions/{id}/retry-outcome`). Seeded unconditionally to the owner.
 * - `promote_contract` — baseline, enforced: gates asking for the attested contract of a tenant that granted this one a copy, to publish it on
 *   this tenant (`/contract/spec/copy-source` and its companion `copy-sources`). Seeded unconditionally to the owner.
 * - `manage_webhooks` — Cat-1, enforced: gates the runtime
 *   event-subscription (webhook) mutation surface; seeded per-plan iff
 *   `webhooks_enabled`.
 * - The remaining six are the Cat-1 plan-feature vocabulary,
 *   landed as `pending` in the enforcement registry: never seeded (hollow-ceiling
 *   guard), no enforcement point until an owning spec wires each one. Names are
 *   kept verbatim (`edit_persona`, not `manage_persona`).
 */
export const RUNTIME_SYSTEM_ACTIONS = [
    'view_traces',
    'view_flows',
    'manage_credentials',
    'manage_role_assignments',
    'manage_webhooks',
    'manage_plugins',
    'manage_mcp_server',
    'edit_persona',
    'manage_ip_allowlist',
    'manage_credit_topups',
    'manage_sso',
    // The verification authority for a channel binding.
    //
    // It is a SYSTEM ACTION and not a transition because whole-declaration ownership
    // left it nowhere else to live. `channel_identities` is the PRODUCT's
    // declaration, and the tenant used to supply the role-gated `unverified → verified`
    // transition by extending it — an extension that is no longer representable, and was
    // never representable safely: an entity's checks are rows of `contract."entities/checks"`
    // keyed by the entity, with no owner of their own, and the entity row carries one owner.
    //
    // What it replaced is worse than a gap. With no transition declared,
    // `verification_status` is an ordinary enum field, so verifying was a PATCH gated by
    // generic `update` on the entity — the same grant that reaches every other field.
    // "Which authority does this call need?" answered "depends on which field you
    // touched". Now the authority is named, and the tenant needs no `update` on
    // `records/channel_identities` at all.
    'verify_channel_binding',
    // The authority to create a record owned by SOMEONE ELSE.
    //
    // A create's owner defaults to the actor, and `owner:create` covers only that. Stating
    // another owner is a separate act: it places a row inside that owner's `owner` scope,
    // where their owner-only reads, updates and confirm guards reach it. It used to follow
    // from ANY named `create` grant — `public` included, so an anonymous visitor could plant
    // a row in another visitor's scope, and an LLM tool call could choose the owner. It is
    // now held only by a role that is granted it, and it composes with the entity's own
    // `create` grant rather than replacing it. The import/restore path needs it, because a
    // snapshot restores each row to the owner it had.
    'assign_record_owner',
    // The authority to import a tenant snapshot at all.
    //
    // A snapshot import is a bulk act over the whole tenant: `clean` deletes every record
    // before writing one, and `restore` reinstates each row to the owner it names. It asked
    // nothing before the file was read, so any runtime caller could empty its tenant. Each
    // record and each role assignment the file carries is still judged by its own door — this
    // decides only whether the import may run.
    'import_tenant_data',
    // The authority to read a chain's signed checkpoints and their anchors, and nothing else.
    //
    // `view_traces` reads every event's content; a tenant that wants a regulator, a claimant or
    // opposing counsel to pin its chain heads had nothing narrower to give. This is that: the
    // heads, never an event. Grantable to `public`, so an anonymous session can read them — and
    // what it reveals (each log's volume per hour and when it moved, through `seq`) is the
    // tenant's choice to publish.
    'read_checkpoints',
    // The authority to read the coverage ratio: of the writes a tenant's mirrored tables recorded,
    // how many a chain event of the same transaction attests. It reveals more than the heads do —
    // the volume of every mirrored table, unchained ones included — so it is its own grant, also
    // grantable to `public`.
    'read_coverage',
    // The authority to issue a credential code for a person the tenant knows:
    // an invitation that sets their first password, or a reset that replaces it — the one way a
    // password is set by someone other than its holder. Never a pseudo-role's: held by every
    // visitor it would reset anyone's password. It does not reach the caller's own record, nor the
    // tenant's owner, whose code only the platform issues; the mechanism refuses both.
    'issue_credential_codes',
    // The authority to read the channel egress outbox: which replies were sent, refused, are
    // undeliverable, or left with no answer (`unknown`) and wait for the provider's own status.
    // Metadata only — a pseudonymous recipient and a content digest, never an address or a body.
    'view_channel_directives',
    // The authority to erase a data subject (ADR-0153 D7): it destroys the key their `personal`
    // values are sealed under, which nothing undoes, so no record grant implies it, `delete` on the
    // subject's entity included. Never a pseudo-role's: held by every visitor, it would let an
    // anonymous session destroy any subject's data.
    'erase_subject',
    // The authority to read what payments left unsettled: a refused outcome, a call to the provider
    // that failed or has no answer, a renewal on a replaced subscription. Metadata only — a ledger
    // row's id and status, never an address or a provider's reference.
    'view_payment_issues',
    // The authority to run again an outcome the write floor refused on a charge the provider settled: the
    // person who asks is the actor of what is chained.
    'retry_payment_outcome',
    // The authority to ask for the attested contract of a tenant that granted this one a copy, to publish it here
    // (`POST /contract/spec/copy-source`). It admits the ASK only: the publication that follows is an
    // ordinary `update` of each section, decided by the target's roles and held for its approvers.
    'promote_contract',
    // The authority to answer a flow callback of a run the caller did not start
    // (`PATCH /runtime/flows/callbacks/{id}`), and nothing else: it reads no callback and no run.
    //
    // An `event_request` step tells an external system of the callback and the address the answer goes
    // to, and the system answers with a tenant key. Answering was admitted by `view_flows`, which also
    // reads every run's callbacks and state, so the key handed out to answer could read far more than
    // the one callback it was told of. The run's starter answers their own run without it. Never a
    // pseudo-role's: held by every visitor, it would let an anonymous session resume anyone's run on a
    // payload of its choosing.
    'answer_flow_callbacks',
] as const;
export type RuntimeSystemAction = typeof RUNTIME_SYSTEM_ACTIONS[number];

/**
 * THE ACTIONS NO DOOR ENFORCES YET — a fact the owner-envelope write path reads, not only
 * gate data.
 *
 * Each is authorable before it is enforced (so the vocabulary above, the zod enum and the DDL
 * CHECK are whole-vocabulary, by design), and none may be SEEDED into an owner envelope: a seeded
 * action whose door does not exist is a ceiling that grants what nothing enforces
 * (authorization §3b). That rule used to exist only where a test looked — the enforcement
 * registry's `pending` entries are fitness data, and one composer's test carried its own copy —
 * so the root tenant's composer and the CLI's `tenants create` / `owner-seed` reached an envelope
 * unchecked. platform-api's owner projection, which every seeder goes through, now refuses a
 * system grant of any action listed here, and `system-action-enforcement-registry` holds this list
 * equal to the registry's `pending` entries, both ways.
 *
 * Wiring an action's door moves it out of this list and into the registry as `enforced`, in the
 * same change.
 */
export const PENDING_RUNTIME_SYSTEM_ACTIONS = [
    'manage_plugins',
    'manage_mcp_server',
    'edit_persona',
    'manage_ip_allowlist',
    'manage_credit_topups',
    'manage_sso',
] as const satisfies ReadonlyArray<RuntimeSystemAction>;

const PENDING_ACTIONS: ReadonlySet<string> = new Set(PENDING_RUNTIME_SYSTEM_ACTIONS);

/** Whether `action` is in the vocabulary with no door yet, and so may not be seeded. */
export function isPendingRuntimeSystemAction(action: string): boolean {
    return PENDING_ACTIONS.has(action);
}

/**
 * THE ACTIONS MORE THAN ONE DOOR NAMES — as constants, so the doors cannot disagree.
 *
 * The problem is one operation governed by two surfaces that each spell the action as a string
 * literal, in packages that do not import each other, with nothing holding them together. There are
 * two cures: one shared constant for the action, or a gate that compares the two spellings.
 *
 * The gate was tried first and three review rounds each defeated its parser with another spelling —
 * `as const`, a block comment, a spread, a same-named local, `.forEach` instead of `for`. Comparing
 * two literals by reading source text is a losing instrument: it must model TypeScript, and the
 * defect it looks for is a one-character edit away from a form it does not model. A shared
 * constant does not detect the divergence, it makes it unrepresentable — `import` is the
 * comparison, checked by the compiler.
 *
 * MEMBERSHIP RULE, so this does not become a speculative table: an action is named here when MORE
 * THAN ONE door names it, and its doors move to it in the same change — a constant nobody reads is
 * data no production code needs. A DOOR IS A SITE THAT DECIDES, which is not the
 * same as a site that calls the canonical reader: `manage_credentials`'s second door is a grant
 * lookup and `verify_channel_binding`'s is an (entity, verb) binding.
 *
 * THIS RULE IS UNGATED, and saying so is the point. Nothing checks membership — not the
 * enforcement registry, not any lint gate — so it lives in prose, and prose is what
 * three successive revisions of the `verify_channel_binding` bullet below each reversed. Mutant
 * corpora in this repository are written FROM docblocks, so an ungated rule that flips produces a
 * corpus aimed at whichever reading was current. Mechanising it — "two or more DECIDING sites in
 * packages that do not import each other ⇒ shared constant" — needs a census of deciding sites,
 * which an accounting table of those sites is the first half of. The second half followed: every
 * deciding site found is now a DECLARED enforcement point, so the census the mechanisation
 * needs exists — as `SYSTEM_ACTION_ENFORCEMENT_REGISTRY` plus `ACTION_NAMED_WITHOUT_A_READER`,
 * asserted total over production `src` in both directions. What is still missing is the rule ITSELF:
 * nothing reads that census and requires an action with two deciding sites in non-importing packages
 * to be a member here. Until something does, this is a convention, and conventions rot.
 *
 * WHAT NO GATE FORCES, said plainly because a draft of this paragraph claimed otherwise. Nothing
 * requires a door to use the constant rather than the literal, and a mutant is why: the two are the
 * SAME VALUE, so a door written either way has not diverged from the other, and the enforcement
 * gate went green on the literal — correctly. What the gate holds is that every door names the
 * action the registry DECLARES, which catches the divergence and catches a rename. The constant's
 * benefit is that a rename reaches every door at once; that is maintenance, and overstating it as
 * an authorization property is how a docblock ends up stronger than its code.
 *
 * TWO MEMBERS, and the census says which others qualify. The first census here counted every
 * canonical reader call and every authority map in production `src`, and that population was too
 * narrow — widening it to every site that NAMES an action changed the answer:
 *
 *   · `manage_role_assignments` — HERE. The HTTP door (`roles-assignments.ts`) and the MCP door
 *     (`MANAGEMENT_TOOL_AUTHORITY` in mcp-server), in packages that do not import each other.
 *     The pair that prompted this table, and both are migrated.
 *   · `manage_credentials` — HERE, and it did not qualify under the narrower census because only
 *     ONE of its doors is a reader call. The second is `permission`'s `provider-bounds-gate.ts`,
 *     which finds the grant carrying the action to apply its plan bounds — and treats a grant it
 *     does NOT find as unbounded (`return true`). So a drift between those two spellings did not
 *     deny, it ALLOWED every provider for every tenant, silently. That direction is why this one
 *     was folded rather than filed: a fail-open whose only protection is two literals agreeing
 *     is not a debt item, and robustness findings are folded.
 *     The lookup then moved onto `findSystemGrant`, whose `action` parameter is typed
 *     `RuntimeSystemAction`, and declared that door in the enforcement registry as a `bounds`
 *     point. WHAT THE TYPE BUYS IS NARROWER THAN THE SENTENCE THAT STOOD HERE. Measured on the
 *     compiler, main against the branch: a misspelled CONSTANT MEMBER
 *     (`SYSTEM_ACTION.MANAGE_CREDENTIALZ`) is TS2551 on BOTH, since the shared constant already
 *     caught it. What compiles clean on main and is TS2345 now is the RAW LITERAL,
 *     `'manage_credentialz'` — the spelling this site used before the constant.
 *   · `view_traces` — five reader calls (traces, trace-replay, trace-bundle, audit-list,
 *     audit-evidence-bundle), plus two dashboard affordances that hide UI and enforce nothing.
 *     Qualifies on the reader calls alone; migrating five doors was outside the scope of the change
 *     that introduced this table, and two of them were not even in the enforcement registry until
 *     the wider census.
 *   · `verify_channel_binding` — QUALIFIES, and getting to that answer took two wrong revisions
 *     worth recording, because both misread the word DOOR. One counted SITES: `channel-bindings.ts`
 *     names the action three times, but a `systemAction?:` TYPE position and the option passed to
 *     `updateRecord` decide nothing, so that file holds ONE door. The next then defined a door as
 *     "makes a reader call" — which would have disqualified `manage_credentials`, an existing
 *     member whose second door is explicitly not a reader call, two bullets up.
 *
 *     A DOOR IS A SITE THAT DECIDES. By that reading `verify_channel_binding` has two, in packages
 *     that do not import each other: the route's reader call, and `runtime-api`'s composition-root
 *     map, which binds the action to the (entity, verb) it may authorize — `record-service` refuses
 *     the write when that binding does not match. It was `undeclared-authority` in the census table
 *     because no ENFORCEMENT POINT covered it, which was a statement about the registry and not
 *     about whether it decides; the pair is now declared as the map-indirected point it had fitted
 *     all along, so the registry and this bullet now agree.
 *
 * An action with ONE door stays a literal at that door: a constant it alone reads buys nothing and
 * is data no production code needs. `manage_webhooks` is that case — one reader
 * call (`events.ts`), and the rest of its sites hand the action OUT rather than check it: two
 * seeders (`compose-owner-bootstrap.ts` and the shared bootstrap helpers) and one dashboard
 * affordance. Naming an action to GRANT it is the opposite direction from naming one to CHECK it,
 * and only the second kind is a door.
 *
 * THIS LIST IS A SNAPSHOT AND THE GATE IS THE AUTHORITY. It went stale inside the change that
 * wrote it — the same round added the second seeder — so an author re-deriving membership should
 * run the census, not read this. `ACTION_NAMED_WITHOUT_A_READER` and the enforcement registry
 * together hold every site; this paragraph explains the RULE, not the current answer.
 */
export const SYSTEM_ACTION = {
    MANAGE_ROLE_ASSIGNMENTS: 'manage_role_assignments',
    MANAGE_CREDENTIALS: 'manage_credentials',
} as const satisfies Readonly<Record<string, RuntimeSystemAction>>;

/**
 * Operational on-path kinds. `records`/`flows`/`llm/services`/`channels` take a
 * dynamic `<name>` after the prefix; `system` is a bare root.
 *
 * `channels/` is the one prefix that is also the start of a CONFIG section path
 * (`channels/credentials`). Every consumer here resolves config membership
 * first, so the section wins; the reserved channel name is what makes that
 * precedence vacuous rather than merely correct.
 */
export const OPERATIONAL_ROOT_PREFIXES = {
    records: 'records/',
    flows: 'flows/instances/',
    llm_services: 'llm/services/',
    channels: 'channels/',
    mcp: 'mcp/',
} as const;
export const SYSTEM_ROOT = 'system' as const;

// ─────────────────────────────────────────────────────────────────────────────
// The role-centric statement shape.
// ─────────────────────────────────────────────────────────────────────────────

/** Every action across every root — the permissive key space of a statement. */
export type AnyAuthorizationAction =
    | ContractAuthorizationAction
    | RecordAuthorizationAction
    | FlowPolicyAction
    | LlmServicePolicyAction
    | ChannelAuthorizationAction
    | McpAuthorizationAction
    | RuntimeSystemAction;

/**
 * Attenuations on a grant. Only the qualifier(s) applicable to the statement's
 * on-path root are admissible — enforced by the zod generator, not the TS type:
 * `fields` on `records/<entity>`, `scope` on `llm/services/<name>`, `when`
 * (shape-scoped conditions) on config / records / flows / system.
 */
/** The qualifiers a statement writes as a selector: each the action takes is written, `{ kind: all }` where it keeps everything. */
export const WRITTEN_QUALIFIERS = ['fields', 'transitions', 'checks', 'locales'] as const;

export interface AuthorizationQualifiers {
    /** The fields the grant keeps; a state field carries the transitions it opens inside its entry. */
    readonly fields?: Selector<AuthoredField>;
    /** `labels` only: the locales a label write is confined to. */
    readonly locales?: Selector<string>;
    /** `approve` on `records/<entity>` only: the transitions whose approval the grant decides, grouped by field. */
    readonly transitions?: Selector<ApprovedField>;
    /** `approve` on `records/<entity>` only: the names of the entity's checks whose approval the grant decides. */
    readonly checks?: Selector<string>;
    readonly scope?: ReadonlyArray<ConversationScope>;
    /** A records grant's `when` is the NAME of one boolean field of the record. */
    readonly when?: string;
    /** A `system` grant's conditions block: the closed conditions vocabulary. */
    readonly conditions?: Readonly<Record<string, unknown>>;
}

/**
 * A single grant: a single-key `{ action: qualifiers }` — always a map, each qualifier the action takes written, `all` where it keeps everything.
 * The action key is a bare `string` here — exactly as the on-path keys are —
 * because the action↔root correspondence and the single-key rule are runtime
 * invariants the zod generator enforces, not shape the TS type can express.
 * This keeps `z.infer<typeof AuthorizationSchema>` structurally equal to
 * {@link AuthorizationConfig} (yaml↔ts alignment, no cast at the parse seam).
 */
export type AuthorizationStatement =
    // The value is optional because the zod arm is a `partialRecord` over the
    // closed action enum (a plain enum-keyed `z.record` is exhaustive in Zod 4).
    // `statementQualifiers` already returns `AuthorizationQualifiers | undefined`,
    // so nothing downstream changes.
    | { readonly [action: string]: AuthorizationQualifiers | undefined };

/**
 * The permissions held on ONE on-path. `on` is a VALUE, matching every other
 * user-item-bearing section (`roles[].name`, `entities[].name`,
 * `llm.services[].name`).
 */
export interface Grant {
    readonly on: string;
    readonly actions: ReadonlyArray<AuthorizationStatement>;
}

/** One role's complete grant set. `role` is a VALUE, for the same reason. */
export interface RoleAuthorization {
    readonly role: string;
    readonly grants: ReadonlyArray<Grant>;
}

/**
 * THE authored and projected authorization shape — role-centric end-to-end:
 * the YAML parser, the DB→projection builder and the
 * runtime resolvers all speak this one type, with no decoupled internal form.
 *
 * A LIST, not a map. Every map key in the contract schema must come from a
 * closed, schema-declared vocabulary; a role name and an on-path are
 * user-defined data, so they are values. That is not cosmetic: with user data in
 * key position the published `schema.json` cannot state the vocabulary at all —
 * it could only describe the SHAPE of a key (and for the on-path it could not
 * even do that: `{"type": "string"}` accepted anything).
 *
 * The container is genuinely internal: ~14 consumers read the flat
 * {@link AuthorizationGrant} stream from {@link iterateGrants}, never this
 * shape, which is why the change reaches them without touching them.
 */
export type AuthorizationConfig = ReadonlyArray<RoleAuthorization>;

// ─────────────────────────────────────────────────────────────────────────────
// Canonical interpretation helpers (single source for classification + access).
// ─────────────────────────────────────────────────────────────────────────────

export type OnPathKind = 'config' | 'records' | 'flows' | 'llm_services' | 'channels' | 'mcp' | 'system';

const CONFIG_SECTION_SET: ReadonlySet<string> = new Set(CONTRACT_SECTION_NAMES);

// ─────────────────────────────────────────────────────────────────────────────
// Per-family declaration — the ONE table the zod parser, the JSON-Schema
// generator and the OpenAPI generator all read.
//
// Before this existed, the action / qualifier / condition-shape tables were
// declared here AND redeclared in `parser/authorization-schemas.ts`. Two copies
// of a closed vocabulary is exactly the drift the seven-mirror gate
// exists to prevent, and it is what kept the published `schema.json` from
// expressing the vocabulary at all.
// ─────────────────────────────────────────────────────────────────────────────

export type AuthorizationQualifierName = 'fields' | 'scope' | 'when' | 'conditions' | 'locales' | 'transitions' | 'checks';

/** `when` shape per family (drives `CONDITION_KEY_SHAPES` via `supportedConditionsSchema`). */
export type PolicyConditionShapeName = 'section' | 'entity' | 'flow' | 'runtime_system';

export interface AuthorizationFamily {
    readonly kind: OnPathKind;
    /** Valid actions, in canonical emission order. */
    readonly actions: ReadonlyArray<string>;
    /** Qualifiers admissible on a statement of this family. */
    readonly qualifiers: ReadonlyArray<AuthorizationQualifierName>;
    /** Condition shape for `when`, or `null` when the family takes no conditions. */
    readonly conditionShape: PolicyConditionShapeName | null;
}

export const AUTHORIZATION_FAMILIES: Readonly<Record<OnPathKind, AuthorizationFamily>> = Object.freeze({
    config: {
        kind: 'config',
        actions: CONFIG_ACTIONS,
        // A config grant takes no `when`: no condition key was ever supported on the `section` shape, so the
        // qualifier only parsed and stored an empty promise. Only `labels` takes a qualifier of its own (`locales`).
        qualifiers: [],
        conditionShape: null,
    },
    records: {
        kind: 'records',
        actions: RECORD_AUTHORIZATION_ACTIONS,
        qualifiers: ['fields', 'when', 'transitions', 'checks'],
        conditionShape: 'entity',
    },
    flows: {
        kind: 'flows',
        actions: FLOW_AUTHORIZATION_ACTIONS,
        // As config: no condition key was ever supported on the `flow` shape. Flows are closed by default (T11).
        qualifiers: [],
        conditionShape: null,
    },
    llm_services: {
        kind: 'llm_services',
        actions: LLM_SERVICE_AUTHORIZATION_ACTIONS,
        // `scope` only — an llm `use` grant carries no `when`. (The shipped parser
        // does not admit it, and evaluation semantics must not change, so the
        // code is authoritative.)
        qualifiers: ['scope'],
        conditionShape: null,
    },
    channels: {
        kind: 'channels',
        actions: CHANNEL_AUTHORIZATION_ACTIONS,
        // NO qualifiers, and that is a decision rather than an omission. `scope`
        // is an llm-services concept (which plane consumes the service);
        // `fields` has no meaning on a channel; and `when` would make the
        // elevation clamp conditional, which is the one place a condition cannot
        // be honest — the clamp runs during role RESOLUTION, before any request
        // context a condition could read. The field it replaces carried no
        // attenuation either.
        qualifiers: [],
        conditionShape: null,
    },
    mcp: {
        kind: 'mcp',
        actions: MCP_AUTHORIZATION_ACTIONS,
        // NO qualifiers, and that is a decision rather than an omission. `when` would be a qualifier with no key: the
        // conditions vocabulary is closed and none of its keys applies to a tool call. A condition
        // on the CALL — "confirm a charge above 1000" — belongs to the tool's own `checks`, which
        // see its arguments; a grant only says who may make the call at all.
        qualifiers: [],
        conditionShape: null,
    },
    system: {
        kind: 'system',
        actions: RUNTIME_SYSTEM_ACTIONS,
        qualifiers: ['conditions'],
        conditionShape: 'runtime_system',
    },
} satisfies Record<OnPathKind, AuthorizationFamily>);

/**
 * The qualifiers a statement of `action` on a `kind` on-path may carry — the family's, less any
 * the action cannot mean. ONE table, read by the parser and by the published-vocabulary gate, so
 * the two cannot disagree about an action-level exception: `assign_owner` names no field, so it
 * takes no `fields`, and `sync` is neither scoped by a field nor conditioned (ADR-0152 D6).
 */
const QUALIFIERS_AN_ACTION_CANNOT_TAKE: Readonly<Partial<Record<OnPathKind, Readonly<Record<string, ReadonlyArray<AuthorizationQualifierName>>>>>> = {
    // `transitions` names the transitions of a state machine an UPDATE may take, so no other action takes it.
    records: {
        create: ['transitions', 'checks'], read: ['transitions', 'checks'], delete: ['transitions', 'checks'], list: ['transitions', 'checks'], update: ['transitions', 'checks'],
        // `approve` decides a held change: it names no field and holds no record condition.
        approve: ['fields', 'when'],
        [RECORD_OWNER_ASSIGNMENT_ACTION]: ['fields', 'transitions', 'checks'], [RECORD_SYNC_ACTION]: ['fields', 'when', 'transitions', 'checks'],
        // `availability` names no field and holds no record condition, and takes no transition.
        [RECORD_AVAILABILITY_ACTION]: ['fields', 'when', 'transitions', 'checks'],
    },
    config: { approve: ['locales'], read: ['locales'] },
};

/**
 * The qualifiers ONE on-path admits beyond its family's. A family is the right grain for a qualifier a whole
 * family means (`fields` on every record, `scope` on every llm service); `locales` means something on exactly one
 * section, the semantic plane, whose texts are the only ones a locale addresses. Declared here, so the parser, the
 * published vocabulary gate and the checker read one table and a second section that takes one is a row, not a branch.
 */
const QUALIFIERS_ONE_ON_PATH_ADMITS: Readonly<Partial<Record<string, ReadonlyArray<AuthorizationQualifierName>>>> = {
    labels: ['locales'],
};

export function qualifiersFor(kind: OnPathKind, action: string, onPath?: string): ReadonlyArray<AuthorizationQualifierName> {
    const excluded = ownValue(QUALIFIERS_AN_ACTION_CANNOT_TAKE[kind] ?? {}, action) ?? [];
    return qualifiersOfPath(kind, onPath).filter((q) => !excluded.includes(q));
}

/** The qualifiers a statement on `onPath` may carry whatever its action: the family's, plus the path's own. */
export function qualifiersOfPath(kind: OnPathKind, onPath?: string): ReadonlyArray<AuthorizationQualifierName> {
    const own = kind === 'config' && onPath !== undefined ? ownValue(QUALIFIERS_ONE_ON_PATH_ADMITS, onPath) ?? [] : [];
    return [...AUTHORIZATION_FAMILIES[kind].qualifiers, ...own];
}

/**
 * Every action across every family, deduplicated and stably ordered. This is the
 * closed action vocabulary the published JSON Schema can finally state as an
 * `enum` — impossible while actions sat in key position.
 */
export const ALL_AUTHORIZATION_ACTIONS: ReadonlyArray<string> = Object.freeze([
    ...new Set(Object.values(AUTHORIZATION_FAMILIES).flatMap((f) => f.actions)),
]);

// ─────────────────────────────────────────────────────────────────────────────
// Published path templates — GENERATED from the vocabulary above.
//
// The HTTP path replicates the path of the applicable source of truth. No
// collapses, no query parameters in place of path segments, no abbreviations.
// The on-path therefore travels as REAL segments — nothing is percent-encoded,
// so the transition's URI normalization has nothing to corrupt. That is the structural
// fix for the shipped defect where `channels` was unreachable.
//
// Corroboration that segments are the right shape: multi-segment config
// sections ALREADY exist as literal path segments elsewhere on this surface
// (`/contract/channels/credentials`, `/contract/mcp-servers/{namespace}`).
// Only the authorization routes encoded them.
//
// Templates are ENUMERATED rather than collapsed into one `{section}` parameter:
// `{section}` would overlap the operational roots (`records`, `flows`, `llm`,
// `system`) and resolution would depend on router declaration order — implicit,
// order-dependent behaviour the constitution rejects.
// ─────────────────────────────────────────────────────────────────────────────

/** Root of the authorization surface, relative to the contract-plane mount. */
export const AUTHORIZATION_ROUTE_ROOT = '/contract/authorization' as const;

/**
 * Casing: identifiers are snake_case in YAML and kebab-case in URLs
 * (`mcp_servers` → `mcp-servers`, matching the shipped
 * `/contract/mcp-servers`). Applied per segment, so it is a derivable rule
 * rather than a lookup table with one entry.
 */
export function toPublishedSegment(segment: string): string {
    return segment.replace(/_/g, '-');
}

export interface AuthorizationPathTemplate {
    readonly kind: OnPathKind;
    /** The on-path as authored — `channels`, or `records/{entity_name}` for a family. */
    readonly onPath: string;
    /** The published item path, relative to the contract-plane mount. */
    readonly path: string;
    /** Path-parameter names appearing in `path`, in order. */
    readonly parameters: ReadonlyArray<string>;
    /** True when the template covers a family of on-paths rather than one literal. */
    readonly isDynamic: boolean;
}

/**
 * The dynamic operational families and the parameters each one takes, in on-path order. `mcp` is
 * the one with two: `mcp/{namespace}/{tool}`.
 */
const OPERATIONAL_TEMPLATES: ReadonlyArray<{ kind: OnPathKind; prefix: string; parameters: ReadonlyArray<string> }> = [
    { kind: 'records', prefix: OPERATIONAL_ROOT_PREFIXES.records, parameters: ['entity_name'] },
    { kind: 'flows', prefix: OPERATIONAL_ROOT_PREFIXES.flows, parameters: ['flow_name'] },
    { kind: 'llm_services', prefix: OPERATIONAL_ROOT_PREFIXES.llm_services, parameters: ['service_name'] },
    { kind: 'channels', prefix: OPERATIONAL_ROOT_PREFIXES.channels, parameters: ['channel_name'] },
    { kind: 'mcp', prefix: OPERATIONAL_ROOT_PREFIXES.mcp, parameters: ['namespace', 'tool'] },
];

/**
 * One `mcp/` segment — a namespace or a tool name: the slug both `McpServerNamespaceSchema` and
 * `McpToolNameSchema` judge with, unanchored so it composes. `mcp-subject-grammar-is-one` holds
 * the parser and `schema.json` to it, and a verdict about a call names the tool through
 * {@link mcpToolOf}.
 */
export const MCP_SEGMENT_PATTERN = SLUG_PATTERN.slice(1, -1);

const MCP_SEGMENT = new RegExp(SLUG_PATTERN);

/**
 * One regular expression per operational family, matching what {@link classifyOnPath} accepts —
 * the parser's `OnPathSchema` and therefore the published `schema.json` are built from it. A
 * one-parameter family takes any non-empty `<name>`, as it always has; `mcp` takes exactly two
 * slug segments, because `mcp/<namespace>` and `mcp/a/b/c` are not tools and both halves are
 * slugs wherever else they are judged.
 */
export const OPERATIONAL_ON_PATH_PATTERNS: ReadonlyArray<RegExp> = Object.freeze(
    OPERATIONAL_TEMPLATES.map(({ prefix, parameters }) => new RegExp(
        `^${prefix}${parameters.length === 1 ? '.+' : parameters.map(() => MCP_SEGMENT_PATTERN).join('/')}$`,
    )),
);

/** The published collection path for one role's grants. */
export const AUTHORIZATION_COLLECTION_TEMPLATE = `${AUTHORIZATION_ROUTE_ROOT}/{role}` as const;

/**
 * Every published item-path template, derived from the canonical vocabulary.
 * Adding a section to `CONTRACT_SECTION_NAMES` adds its route here with no
 * further edit — which is what keeps the surface inside the seven-mirror gate.
 *
 * **The config templates come FIRST, and that order is load-bearing**:
 * the route layer mounts one Express route per template in this order, so the
 * literal `/authorization/{role}/channels/credentials` is declared before the
 * dynamic `/authorization/{role}/channels/{channel_name}` and wins the match.
 * The objection to a collapsed `{section}` parameter was that resolution would
 * depend on router *declaration* order; here the declaration order is DERIVED
 * from the canonical set rather than hand-written, and the case it disambiguates
 * cannot occur anyway (`credentials` is a reserved channel name). Both halves are
 * gated — reorder this array and the gate fails.
 */
export const AUTHORIZATION_PATH_TEMPLATES: ReadonlyArray<AuthorizationPathTemplate> = Object.freeze([
    ...CONTRACT_SECTION_NAMES.map((section) => ({
        kind: 'config' as OnPathKind,
        onPath: section,
        path: `${AUTHORIZATION_COLLECTION_TEMPLATE}/${section.split('/').map(toPublishedSegment).join('/')}`,
        parameters: ['role'] as ReadonlyArray<string>,
        isDynamic: false,
    })),
    ...OPERATIONAL_TEMPLATES.map(({ kind, prefix, parameters }) => {
        const tail = parameters.map((parameter) => `{${parameter}}`).join('/');
        return {
            kind,
            onPath: `${prefix}${tail}`,
            path: `${AUTHORIZATION_COLLECTION_TEMPLATE}/${prefix}${tail}`,
            parameters: ['role', ...parameters] as ReadonlyArray<string>,
            isDynamic: true,
        };
    }),
    {
        kind: 'system' as OnPathKind,
        onPath: SYSTEM_ROOT,
        path: `${AUTHORIZATION_COLLECTION_TEMPLATE}/${SYSTEM_ROOT}`,
        parameters: ['role'] as ReadonlyArray<string>,
        isDynamic: false,
    },
]);

/**
 * Classify an on-path by closed-set membership (namespace integrity):
 * an exact config-section path, or an operational root (bare `system`, or a
 * `<prefix><name>` with a non-empty name). Returns `null` for anything else —
 * the caller fails closed.
 */
export function classifyOnPath(onPath: string): OnPathKind | null {
    if (CONFIG_SECTION_SET.has(onPath)) return 'config';
    if (onPath === SYSTEM_ROOT) return 'system';
    if (onPath.startsWith(OPERATIONAL_ROOT_PREFIXES.llm_services)) {
        return onPath.length > OPERATIONAL_ROOT_PREFIXES.llm_services.length ? 'llm_services' : null;
    }
    // AFTER the config test above, which is what makes `channels/credentials`
    // the section and not a channel named `credentials`.
    if (onPath.startsWith(OPERATIONAL_ROOT_PREFIXES.channels)) {
        return onPath.length > OPERATIONAL_ROOT_PREFIXES.channels.length ? 'channels' : null;
    }
    if (onPath.startsWith(OPERATIONAL_ROOT_PREFIXES.records)) {
        return onPath.length > OPERATIONAL_ROOT_PREFIXES.records.length ? 'records' : null;
    }
    if (onPath.startsWith(OPERATIONAL_ROOT_PREFIXES.flows)) {
        return onPath.length > OPERATIONAL_ROOT_PREFIXES.flows.length ? 'flows' : null;
    }
    if (onPath.startsWith(OPERATIONAL_ROOT_PREFIXES.mcp)) {
        return mcpToolOf(onPath) !== undefined ? 'mcp' : null;
    }
    return null;
}

/**
 * The `(namespace, tool)` an `mcp/<namespace>/<tool>` on-path names, or undefined for anything
 * else — `mcp/stripe` (no tool), `mcp/stripe/`, `mcp/a/b/c` and a segment that is not a slug
 * included. Exactly two slug segments, because there is no namespace-wide grant and both halves are
 * slugs wherever else they are judged ({@link MCP_SEGMENT_PATTERN}).
 */
export function mcpToolOf(onPath: string): { readonly namespace: string; readonly tool: string } | undefined {
    if (!onPath.startsWith(OPERATIONAL_ROOT_PREFIXES.mcp)) return undefined;
    const segments = onPath.slice(OPERATIONAL_ROOT_PREFIXES.mcp.length).split('/');
    if (segments.length !== 2) return undefined;
    const [namespace, tool] = segments as [string, string];
    if (!MCP_SEGMENT.test(namespace) || !MCP_SEGMENT.test(tool)) return undefined;
    return { namespace, tool };
}

/**
 * The `<name>` of an operational on-path (`records/order` → `order`), or undefined.
 *
 * Config sections short-circuit FIRST. Before `channels/` was an operational
 * prefix no config section shared a prefix with one, so the loop below could not
 * mis-fire; `channels/credentials` is a config path that starts with an
 * operational prefix, and without this guard it would yield the name
 * `credentials` on a grant that has no name at all.
 */
export function onPathName(onPath: string): string | undefined {
    if (CONFIG_SECTION_SET.has(onPath)) return undefined;
    for (const prefix of [
        OPERATIONAL_ROOT_PREFIXES.llm_services,
        OPERATIONAL_ROOT_PREFIXES.records,
        OPERATIONAL_ROOT_PREFIXES.flows,
        OPERATIONAL_ROOT_PREFIXES.channels,
        OPERATIONAL_ROOT_PREFIXES.mcp,
    ]) {
        if (onPath.startsWith(prefix) && onPath.length > prefix.length) return onPath.slice(prefix.length);
    }
    return undefined;
}

/**
 * The `<name>` of an operational on-path, for a caller that holds an on-path and no grant (a remove by on-path), and for
 * {@link iterateGrants}, which is where a grant gets its `name`. A grant needs none: its `kind` carries it.
 *
 * Every on-path such a caller reaches was classified into an operational family first, so `onPathName`
 * always answers. It throws anyway, an `InfrastructureError` (a 500 of one class on either side of a
 * transaction), because of what `undefined` would do to a caller that hands the name to a repository's
 * `list` as a filter: the repository skips an `undefined` filter, and removing one grant would remove
 * every grant the role holds in the family.
 */
export function requireOperationalName(onPath: string): string {
    const name = onPathName(onPath);
    if (name === undefined) {
        throw new InfrastructureError('authorization: an on-path names no operational target, so a store keyed by name cannot address one grant on it', { path: declared(onPath) });
    }
    return name;
}

/** The action named by a statement, whether bare or attenuated. */
export function statementAction(statement: AuthorizationStatement): AnyAuthorizationAction {
    return Object.keys(statement)[0] as AnyAuthorizationAction;
}

/** The qualifiers on a statement, or undefined when bare. */
export function statementQualifiers(statement: AuthorizationStatement): AuthorizationQualifiers | undefined {
    return statement[statementAction(statement)];
}

// ─────────────────────────────────────────────────────────────────────────────
// Grant conversion — the single engine every consumer shares (importer routes
// grants to tables, exporter/projection rebuild role-centric, validator/differ
// compare grant sets). Keeps the role-centric interpretation in ONE place.
// ─────────────────────────────────────────────────────────────────────────────

/** The default `scope` for an llm-service `use` grant (bare `use` ⟺ `[runtime]`). */
export const DEFAULT_LLM_SCOPE: ReadonlyArray<ConversationScope> = ['runtime'];
/** Canonical `scope` ordering (contract before runtime) — byte-stable export. */
const SCOPE_ORDER: ReadonlyArray<ConversationScope> = ['contract', 'runtime'];

/** What every grant carries — one per (role, on-path, action). */
interface AuthorizationGrantBase {
    readonly role: string;
    readonly onPath: string;
    readonly action: AnyAuthorizationAction;
    readonly fields?: ReadonlyArray<string>;
    readonly scope?: ReadonlyArray<ConversationScope>;
    readonly when?: Readonly<Record<string, unknown>>;
    /** The locales a `labels` write is confined to; absent = every locale. */
    readonly locales?: ReadonlyArray<string>;
    /**
     * The transitions of the state fields the grant names, stored: a bare field name is every transition of that field, a
     * `<field>.<from>-><to>` reference one of them. On an `update`, `fields` names the fields and this holds an entry for each
     * state field among them (NULL when `fields` is, every field with every transition); on an `approve`, absent is every
     * transition and `[]` none.
     */
    readonly transitions?: ReadonlyArray<string>;
    /** The checks an `approve` decides; absent = every check, `[]` none. */
    readonly checks?: ReadonlyArray<string>;
}

/** The kinds of on-path that name something: `records/<entity>`, `flows/<flow>`, `llm_services/<service>`, `channels/<channel>`, `mcp/<namespace>/<tool>`. */
export type OperationalOnPathKind = Exclude<OnPathKind, 'config' | 'system'>;

/** A grant on a named operational thing: `name` is the `<name>` of its on-path (`records/order` → `order`, `mcp/stripe/charge` → `stripe/charge`). */
export interface OperationalAuthorizationGrant extends AuthorizationGrantBase {
    readonly kind: OperationalOnPathKind;
    readonly name: string;
}

/** A grant on a contract section (`config`) or the system: it names nothing. */
export interface NamelessAuthorizationGrant extends AuthorizationGrantBase {
    readonly kind: 'config' | 'system';
    readonly name?: undefined;
}

/** A flattened, normalized grant. Its `kind` says whether it names anything: narrowing on it is what a `name` check used to be. */
export type AuthorizationGrant = OperationalAuthorizationGrant | NamelessAuthorizationGrant;

/**
 * A predicate selecting the grants of one operational kind, narrowed to carry the `name` they all have:
 * `grants.filter(isGrantOfKind('records'))`. A bare `g.kind === 'records'` arrow narrows nothing inside
 * `filter`, because TypeScript cannot infer that the other members are excluded.
 */
export function isGrantOfKind<K extends OperationalOnPathKind>(kind: K): (grant: AuthorizationGrant) => grant is OperationalAuthorizationGrant & { readonly kind: K } {
    return (grant): grant is OperationalAuthorizationGrant & { readonly kind: K } => grant.kind === kind;
}

/**
 * Flatten a role-centric block into normalized grants. Unknown paths fail closed
 * (skipped).
 *
 * THE single read seam over authorization, and the one place a grant's `name` is derived: an
 * operational kind yields the `name` of its on-path ({@link requireOperationalName}) and
 * `config`/`system` yield none, so a consumer narrows on `kind` and never re-checks `name`.
 */
export function* iterateGrants(auth: AuthorizationConfig): Generator<AuthorizationGrant> {
    for (const { role, grants } of auth) {
        for (const { on: onPath, actions: statements } of grants) {
            const kind = classifyOnPath(onPath);
            if (kind === null) continue;
            for (const statement of statements) {
                const q = statementQualifiers(statement);
                const action = statementAction(statement);
                // `update` keeps its transitions inside its fields; `approve` decides them grouped by field.
                const lowered = String(action) === 'approve' ? { transitions: lowerApproved(q?.transitions) } : lowerFields(q?.fields);
                const base = {
                    role, onPath, action,
                    fields: String(action) === 'approve' ? undefined : lowered.fields ?? storedList(q?.fields as Selector<string> | undefined),
                    scope: q?.scope,
                    when: conditionsOfWhen(q?.when ?? q?.conditions, lowered.transitions),
                    locales: storedList(q?.locales),
                    transitions: lowered.transitions?.map((entry) => entry.transition),
                    checks: storedList(q?.checks),
                };
                if (kind === 'config' || kind === 'system') yield { ...base, kind };
                else yield { ...base, kind, name: requireOperationalName(onPath) };
            }
        }
    }
}

/** What an approval is of: a transition (its field-qualified reference, `"<field>.<from>-><to>"`) or a check (its name). */
export type ApprovalSubject = { readonly transition: string } | { readonly check: string };

/**
 * WHO DECIDES an approval, read off a contract's grants: the roles with an `approve` grant on `records/<entityName>` that names
 * `subject` — a grant's `transitions` and `checks` are each a selector, so one that is `{ kind: all }` names every one — each once, in the order the block names them. The pseudo-roles
 * never decide: `public` is every principal, and `owner` a relation to one record. The runtime's roster over the stored rows is
 * `approvalDecidingRoles` (`record-authorization`); this is the same rule over a document, which publish judges.
 */
export function rolesDecidingApproval(auth: AuthorizationConfig | undefined, entityName: string, subject: ApprovalSubject): string[] {
    const roles = new Set<string>();
    for (const grant of iterateGrants(auth ?? [])) {
        if (grant.kind !== 'records' || grant.name !== entityName || String(grant.action) !== 'approve' || isPseudoRole(grant.role)) continue;
        if ('transition' in subject ? grantDecidesTransition(grant, subject.transition) : grant.checks === undefined || grant.checks.includes(subject.check)) roles.add(grant.role);
    }
    return [...roles];
}

/**
 * The roles an authorization lets take the transition `"<from>-><to>"` of `field` on `entityName`: each role holding an `update`
 * on the entity whose entry for the state field selects the transition (`fields: { kind: all }` selects every one). A pseudo-role is named
 * as it is granted, so an `owner` grant is `owner`. The grants are the one reader of who may take a transition.
 */
export function rolesTakingTransition(auth: AuthorizationConfig | undefined, entityName: string, field: string, transition: string): string[] {
    // `transition` is the transition's name, `<from>-><to>`; the grant's entry for its field is what selects it.
    const roles = new Set<string>();
    for (const grant of iterateGrants(auth ?? [])) {
        if (grant.kind !== 'records' || grant.name !== entityName || String(grant.action) !== 'update') continue;
        if (grantOpensTransition(grant, `${field}${TRANSITION_FIELD_SEPARATOR}${transition}`)) roles.add(grant.role);
    }
    return [...roles];
}

/**
 * The roles an authorization grants `approve` on each contract section. Whoever holds one of them,
 * through a live assignment, approves a change to that section, so both planes read who may approve
 * through this one derivation.
 */
export function approveRolesOf(auth: AuthorizationConfig | undefined): Map<ContractSectionName, Set<string>> {
    const roles = new Map<ContractSectionName, Set<string>>();
    for (const grant of iterateGrants(auth ?? [])) {
        if (grant.kind !== 'config' || grant.action !== 'approve') continue;
        const section = grant.onPath as ContractSectionName;
        const held = roles.get(section) ?? new Set<string>();
        held.add(grant.role);
        roles.set(section, held);
    }
    return roles;
}

/** The effective `scope` of an llm `use` grant (bare defaults to `[runtime]`). */
export function effectiveLlmScope(grant: AuthorizationGrant): ReadonlyArray<ConversationScope> {
    return grant.scope && grant.scope.length > 0 ? grant.scope : DEFAULT_LLM_SCOPE;
}

/** Canonical action emission order — read from the single family table, never redeclared. */
const ACTION_ORDER_BY_KIND: Record<OnPathKind, ReadonlyArray<string>> = {
    config: AUTHORIZATION_FAMILIES.config.actions,
    records: AUTHORIZATION_FAMILIES.records.actions,
    flows: AUTHORIZATION_FAMILIES.flows.actions,
    llm_services: AUTHORIZATION_FAMILIES.llm_services.actions,
    channels: AUTHORIZATION_FAMILIES.channels.actions,
    mcp: AUTHORIZATION_FAMILIES.mcp.actions,
    system: AUTHORIZATION_FAMILIES.system.actions,
};

const ONPATH_KIND_ORDER: ReadonlyArray<OnPathKind> = ['config', 'records', 'flows', 'llm_services', 'channels', 'mcp', 'system'];

function onPathSortKey(onPath: string): [number, number, string] {
    const kind = classifyOnPath(onPath);
    if (kind === 'config') {
        return [0, CONTRACT_SECTION_NAMES.indexOf(onPath as ContractSectionName), ''];
    }
    const kindIdx = kind ? ONPATH_KIND_ORDER.indexOf(kind) : ONPATH_KIND_ORDER.length;
    return [1, kindIdx, onPath];
}

function compareOnPaths(a: string, b: string): number {
    const [ka, ia, na] = onPathSortKey(a);
    const [kb, ib, nb] = onPathSortKey(b);
    return ka - kb || ia - ib || na.localeCompare(nb);
}

function isDefaultScope(scope: ReadonlyArray<ConversationScope>): boolean {
    return scope.length === 1 && scope[0] === 'runtime';
}

const STATEMENT_KEY_ORDER = ['fields', 'transitions', 'checks', 'locales', 'scope', 'when', 'conditions'] as const;

function grantToStatement(kind: OnPathKind, onPath: string, grant: MergedGrant): AuthorizationStatement {
    const q: { fields?: Selector<AuthoredField>; scope?: ConversationScope[]; when?: string; conditions?: Record<string, unknown>; locales?: Selector<string>; transitions?: Selector<ApprovedField>; checks?: Selector<string> } = {};
    const isApprove = String(grant.action) === 'approve';
    // An EMPTY `fields` is kept: it is the grant of no field, which the floor enforces as such (`unionPolicyFieldAllowlists`); a state
    // field a grant keeps carries its transitions inside its entry.
    if (!isApprove && grant.fields) q.fields = liftFields(grant.fields, grant.transitions, grant.when);
    const scope = grant.scope;
    if (kind === 'llm_services' && scope && !isDefaultScope(scope)) {
        q.scope = SCOPE_ORDER.filter((s) => scope.includes(s));
    }
    const when = grant.when && Object.keys(grant.when).length > 0 ? whenOfConditions(grant.when) : undefined;
    if (when !== undefined) { if (typeof when === 'string') q.when = when; else q.conditions = { ...when }; }
    if (grant.locales) q.locales = selectorOfStored(grant.locales);
    // Only a records `approve` decides transitions and checks: a section's and a tool's takes no qualifier.
    if (isApprove && kind === 'records') {
        q.transitions = liftApproved(grant.transitions, grant.when);
        q.checks = selectorOfStored(grant.checks);
    }
    // A qualifier the action takes and the grant leaves unnarrowed is written `{ kind: all }`: the statement always says what it allows.
    const taken = new Set(qualifiersFor(kind, grant.action, onPath));
    for (const name of WRITTEN_QUALIFIERS) if (taken.has(name) && q[name] === undefined) q[name] = selectAll() as never;
    // One key order, whichever qualifier was filled in last, so the export is byte-stable against what an author writes.
    const ordered: Record<string, unknown> = {};
    for (const name of STATEMENT_KEY_ORDER) if (q[name] !== undefined) ordered[name] = q[name];
    return { [grant.action]: ordered as typeof q };
}

interface MergedGrant {
    action: AnyAuthorizationAction;
    fields?: ReadonlyArray<string>;
    scope?: ConversationScope[];
    when?: Readonly<Record<string, unknown>>;
    locales?: ReadonlyArray<string>;
    transitions?: ReadonlyArray<string>;
    checks?: ReadonlyArray<string>;
}

export interface BuildAuthorizationOptions {
    /** Declared role order (exporter byte-stability); roles not listed sort last, alphabetically. */
    readonly roleOrder?: ReadonlyArray<string>;
}

/**
 * Rebuild a role-centric block from normalized grants in canonical order
 * (roles by declared order, on-paths by the canonical-set order, actions by each
 * root's declared action order) with default-elision (`use`+`[runtime]` → bare
 * `use`; an empty `when` dropped) — the byte-stable inverse of {@link iterateGrants}. An empty
 * `fields` is NOT a default: it grants no field, so it is emitted as `fields: []`.
 * The two `scope` rows of one llm-services grant merge back into a single `use`.
 */
export function buildAuthorizationConfig(
    grants: Iterable<AuthorizationGrant>,
    options?: BuildAuthorizationOptions,
): AuthorizationConfig {
    // Classified here the way `iterateGrants` classifies, and skipped the way it skips an on-path no
    // family claims (`records/` with no name, in a hand-built grant). Such an on-path has no action
    // order and no reader evaluates it. The `!` this replaces emitted it at one action and threw a
    // TypeError in the sort at two.
    const byRole = new Map<string, Map<string, { kind: OnPathKind; actions: Map<string, MergedGrant> }>>();
    for (const g of grants) {
        const kind = classifyOnPath(g.onPath);
        if (kind === null) continue;
        let paths = byRole.get(g.role);
        if (!paths) { paths = new Map(); byRole.set(g.role, paths); }
        let entry = paths.get(g.onPath);
        if (!entry) { entry = { kind, actions: new Map() }; paths.set(g.onPath, entry); }
        const actions = entry.actions;
        const existing = actions.get(g.action);
        if (existing) {
            if (g.scope) existing.scope = [...new Set([...(existing.scope ?? []), ...g.scope])];
        } else {
            actions.set(g.action, { action: g.action, fields: g.fields, scope: g.scope ? [...g.scope] : undefined, when: g.when, locales: g.locales, transitions: g.transitions, checks: g.checks });
        }
    }

    const roleRank = new Map((options?.roleOrder ?? []).map((r, i) => [r, i]));
    const roles = [...byRole].sort(([a], [b]) => {
        const ra = roleRank.get(a) ?? Number.MAX_SAFE_INTEGER;
        const rb = roleRank.get(b) ?? Number.MAX_SAFE_INTEGER;
        return ra - rb || a.localeCompare(b);
    });

    const out: RoleAuthorization[] = [];
    for (const [role, paths] of roles) {
        const onPaths = [...paths].sort(([a], [b]) => compareOnPaths(a, b));
        const grantsForRole: Grant[] = [];
        for (const [onPath, { kind, actions }] of onPaths) {
            const order = ACTION_ORDER_BY_KIND[kind];
            // A stored grant of NO field (an empty `fields`) grants nothing, and a `fields` selector keeps at least one field, so it has no
            // statement to be written as: it is left out of the export, which says the same thing.
            const merged = [...actions.values()].filter((grant) => grant.fields == null || grant.fields.length > 0 || grant.action === 'approve').sort(
                (a, b) => order.indexOf(a.action) - order.indexOf(b.action) || a.action.localeCompare(b.action),
            );
            if (merged.length === 0) continue;
            grantsForRole.push({
                on: onPath,
                actions: merged.map((grant) => grantToStatement(kind, onPath, grant)),
            });
        }
        out.push({ role, grants: grantsForRole });
    }
    return out;
}

/**
 * The published item path addressing one grant. Inverse of
 * {@link publishedPathToOnPath}.
 *
 * NEITHER HALF HAS A PRODUCTION CALLER, and the sentence that stood here claimed both did
 * ("the route layer, the OpenAPI generator and the SDK share one derivation instead of
 * three"). The route layer never parsed a URL: its item routes are GENERATED from
 * `AUTHORIZATION_PATH_TEMPLATES`, so each one already knows its own on-path. The last
 * caller of the inverse was the collection POST, which resolved the on-path out of a
 * request BODY through it — accepting `mcp-servers` and `mcp_servers` for one section
 * while echoing only the second back — and that was replaced with `classifyOnPath`,
 * because a body is not a URL. Both are kept, tested as a round-trip pair, and used by
 * nothing; that is a fact worth stating rather than a claim worth repeating.
 */
export function onPathToPublishedPath(role: string, onPath: string): string | null {
    if (classifyOnPath(onPath) === null) return null;
    const segments = CONFIG_SECTION_SET.has(onPath)
        ? onPath.split('/').map(toPublishedSegment).join('/')
        : onPath;
    return `${AUTHORIZATION_ROUTE_ROOT}/${role}/${segments}`;
}

/**
 * Recover the authored on-path from published segments. Config sections come
 * back through the kebab→snake inverse; operational roots pass through
 * untouched because their `<name>` is user data, not an identifier this layer
 * may re-case. Returns `null` for anything outside the canonical set — the
 * caller answers 400, distinguishing an unknown NAME from an
 * unroutable URL.
 */
export function publishedPathToOnPath(segments: ReadonlyArray<string>): string | null {
    if (segments.length === 0) return null;
    const joined = segments.join('/');
    if (joined === SYSTEM_ROOT) return SYSTEM_ROOT;
    for (const { prefix } of OPERATIONAL_TEMPLATES) {
        if (joined.startsWith(prefix) && joined.length > prefix.length) {
            return classifyOnPath(joined) !== null ? joined : null;
        }
    }
    const desegmented = segments.map((s) => s.replace(/-/g, '_')).join('/');
    // Most sections have no underscore, so the inverse is identity for them;
    // `mcp-servers` is the one that actually round-trips
    // through the replacement.
    for (const candidate of [joined, desegmented]) {
        if (CONFIG_SECTION_SET.has(candidate)) return candidate;
    }
    return null;
}

/**
 * Every qualifier ANY on-path of `kind` admits: what one published qualifiers schema per family has to state, since the
 * wire has no schema per section. A path that does not admit one still refuses it, in the parser.
 */
export function qualifiersAnyPathAdmits(kind: OnPathKind): ReadonlyArray<AuthorizationQualifierName> {
    const own = kind === 'config' ? Object.values(QUALIFIERS_ONE_ON_PATH_ADMITS).flatMap((q) => q ?? []) : [];
    return [...new Set([...AUTHORIZATION_FAMILIES[kind].qualifiers, ...own])];
}
