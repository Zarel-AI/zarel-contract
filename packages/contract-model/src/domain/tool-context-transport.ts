// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The trusted context that crosses the MCP tool transport — declared ONCE.
 *
 * WHY THIS FILE EXISTS. The set of fields that ride from the orchestrator to a tool
 * handler was written out BY HAND in five places, and every one of them listed the
 * same five keys:
 *
 *   - `mcp-server/src/infrastructure/context-tool-wrapper.ts`  — `CONTEXT_KEYS`
 *   - `mcp-executor/src/reserved-context-keys.ts`              — `RESERVED_CONTEXT_KEYS`
 *   - `mcp-server/src/auth/runtime-token-verifier.ts`           — the `extra` literal
 *   - `mcp-server/src/auth/extract-context.ts`                 — the returned object
 *   - `mcp-server/src/entity-tool-generator.ts`                — the `UserContext` literal, ×5
 *
 * When the party pair (`channel_name` + `party_ref`) was added to the actor,
 * all five kept listing five keys. The pair was therefore dropped on every tool
 * call: `actorPartyOf(userContext)` returned `undefined` in `ConfirmationGate`, the
 * consent digest bound `actor:'anonymous', party_ref:null` for EVERY channel
 * visitor, and a confirmation token minted for one visitor verified for another —
 * the write of one party executing on the consent of a different one.
 *
 * Deriving the stdio sites from one list fixed those copies, and the SAME defect came
 * back one level up: `UserContext.locale` existed, the REST edge filled it,
 * and the list had no row for it — so every prompt a guard rendered on the
 * conversation path came out in the canonical locale for a Spanish visitor. The list
 * agreed with its five consumers and with nothing about the type it carries. So the
 * `UserContext` half is now a table KEYED BY `UserContext` and held TOTAL by the
 * compiler: a field added there does not build until it is carried here or excluded
 * here with a reason.
 *
 * Not only identity crosses here — the turn (`_session_key`, `_turn_number`) and the
 * actor's language (`_locale`, presentation only) ride the same trusted channel, under
 * the same strip-then-inject rule. That is why this is the TOOL CONTEXT transport.
 *
 * WHAT DERIVES FROM IT, and what does not. The stdio wrapper's key list, the executor's
 * reserved (stripped) keys, record-service's strip of a params bag before it becomes record
 * data, the handler-side actor type and the actor a handler builds (`actorContextOf`, walked
 * over `USER_CONTEXT_CARRIED`) all come from this table. Two
 * sites still name fields, each held by a test rather than by derivation: the executor's
 * injection, which maps each key to its differently-named `ExecutionContext` source, and
 * `extractContext`, which decides per field what a value may be. The HTTP transport's
 * `runtime-token-verifier.ts` is NOT a copy of this table: it maps the VERIFIED JWT claims,
 * and the claims schema carries only the tenant, the user and the party pair — no locale
 * and no assumed role — so a caller over HTTP gets the canonical locale until a claim
 * carries one.
 *
 * ADDING A FIELD: add it to `UserContext` and the build tells you to decide it here, with its `kind`;
 * `lint-user-context-holds-identity-only` then holds the kind to its closed lists.
 * There is deliberately no way to opt a site out — a site that must not carry a field
 * is a different transport, not a shorter copy of this one.
 */

import type { UserContext } from './types/permission.js';

/**
 * One carried field, in both of the shapes the transport needs it.
 *
 * The two names differ because the transport has two halves with different
 * collision risks. `wire` is how the field travels as a tool ARGUMENT, always
 * `_`-prefixed so it can never collide with a same-named business field — the
 * bare `tenant_name` and `channel_name` are legitimate record columns
 * (`environments.tenant_name`, `contract."channels".name`), which is exactly why the
 * prefix convention exists. `extra` is the key it lands on in `authInfo.extra`,
 * where `tenant_name`/`user_name` are un-prefixed for historical reasons the MCP
 * SDK's own `AuthInfo` shape imposes, and everything else keeps its prefix.
 */
export interface ToolContextField {
    readonly wire: string;
    readonly extra: string;
}

/** A `UserContext` field the tool transport does NOT carry, and why. */
interface ExcludedField {
    readonly excluded: string;
}

/**
 * What a `UserContext` field IS. The actor is IDENTITY: who is acting and as what (tenant, user, the
 * assumed role, the party pair). `provenance` is the closed set of fields that rode the actor before
 * this class existed — evidence about the call that authorizes nothing (locale, origin, the run and
 * conversation links, the REST edge peer). A field enters `identity` only when it IS identity, never a value
 * a write carries: such a value is a parameter of the write boundary (dependency injection over ambient
 * state, ADR-0103). `provenance` is frozen — `lint-user-context-holds-identity-only` fails a new member
 * of either class that it has not been shown, so a new cross-cutting concern cannot ride the actor.
 */
type UserContextFieldKind = 'identity' | 'provenance';

type ClassifiedField = (ToolContextField | ExcludedField) & { readonly kind: UserContextFieldKind };

const isCarried = (field: ToolContextField | ExcludedField): field is ToolContextField =>
    'wire' in field;

/**
 * Every `UserContext` field, decided and classified (`kind`). TOTAL: the `satisfies` refuses a missing key
 * and an unknown one alike, so this table cannot fall behind the type it carries.
 *
 * `channel_name`/`party_ref` are the party pair. They travel together or not at all —
 * but this table does not enforce that, and must not: it declares what CAN cross,
 * while `actorPartyOf` is the one place that decides whether what arrived is a valid
 * party. Two mechanisms with one job is what this file exists to stop.
 */
const USER_CONTEXT_TRANSPORT = {
    tenant_name: { kind: 'identity', wire: '_tenant_name', extra: 'tenant_name' },
    user_name: { kind: 'identity', wire: '_user_name', extra: 'user_name' },
    assumed_role: { kind: 'identity', wire: '_assumed_role', extra: '_assumed_role' },
    channel_name: { kind: 'identity', wire: '_channel_name', extra: '_channel_name' },
    party_ref: { kind: 'identity', wire: '_party_ref', extra: '_party_ref' },
    // Presentation only, like the field itself: what a guard's prompt is rendered in.
    locale: { kind: 'provenance', wire: '_locale', extra: '_locale' },
    // Provenance only: who the run is on behalf of when that is not the actor (a completion cascade
    // runs as the automation actor). ONE key carrying the `OriginIdentity` object, judged on arrival
    // by `originIdentityOf`, so a half party pair is dropped rather than trusted. Nothing authorizes
    // on it; it is what an approval request the write raises records as its originator.
    origin: { kind: 'provenance', wire: '_origin', extra: '_origin' },
    // which unattended run the write belongs to — it decides whether a `confirm` guard asks
    // the actor or raises an approval request. One object, judged on arrival by `unattendedRunOf`.
    // Carried ONLY over the trusted transport: the HTTP path never copies a tool argument into
    // `authInfo.extra`, so a public caller cannot make itself unattended.
    unattended_run: { kind: 'provenance', wire: '_unattended_run', extra: '_unattended_run' },
    // which flow run the call's results flow into, so a record read links its subject to the run's
    // key before it opens a `personal` value. Trusted transport only, like `unattended_run`.
    run_instance_id: { kind: 'provenance', wire: '_run_instance_id', extra: '_run_instance_id' },
    // which step of that run makes the call, what a verdict of its write names. Trusted
    // transport only, like `run_instance_id`.
    run_step: { kind: 'provenance', wire: '_run_step', extra: '_run_step' },
    // which conversation session the call's results flow into, so a record read links its subject to
    // the session's key. Trusted transport only, like `run_instance_id`.
    conversation_session: { kind: 'provenance', wire: '_conversation_session', extra: '_conversation_session' },
    // the conversation's hold on the write: the row a replay's minted subjects are read from,
    // never a reference. One object, judged on arrival. Trusted transport only, like `unattended_run`.
    conversation_hold: { kind: 'provenance', wire: '_conversation_hold', extra: '_conversation_hold' },
    preferences: { kind: 'identity', excluded: 'the identity\'s declared language, read once by the locale resolution before any tool call; a tool receives the resolved `locale`' },
    ip_address: { kind: 'provenance', excluded: 'the HTTP peer of the REST edge request; read only by the conversation quota, which runs at the REST edge before any tool call' },
    user_agent: { kind: 'provenance', excluded: 'the client string of the REST edge request; no tool-path reader exists' },
} as const satisfies Record<keyof UserContext, ClassifiedField>;

type UserContextTransport = typeof USER_CONTEXT_TRANSPORT;

/** The `UserContext` fields the transport carries — computed from the table, never listed. */
export type CarriedUserContextField = {
    [K in keyof UserContextTransport]: UserContextTransport[K] extends ToolContextField ? K : never;
}[keyof UserContextTransport];

/**
 * The part of `UserContext` a tool handler receives. A type, not a second list: the handler-side
 * actor shape was itself a hand-written copy of these fields, so it gains a field the day a row
 * is added here.
 */
export type ToolCarriedUserContext = Pick<UserContext, CarriedUserContextField>;

/** The carried `UserContext` fields, by name, with their transport keys — for the arrival checks. */
export const USER_CONTEXT_CARRIED: ReadonlyArray<readonly [CarriedUserContextField, ToolContextField]> =
    (Object.entries(USER_CONTEXT_TRANSPORT) as Array<[keyof UserContextTransport, ToolContextField | ExcludedField]>)
        .flatMap(([name, field]) => (isCarried(field) ? [[name as CarriedUserContextField, field] as const] : []));

/** The turn a call belongs to — conversation context, not the actor. */
const TURN_CONTEXT_TRANSPORT: readonly ToolContextField[] = [
    { wire: '_session_key', extra: '_session_key' },
    { wire: '_turn_number', extra: '_turn_number' },
];

/** The canonical set of carried fields. Order is not significant. */
export const TOOL_CONTEXT_TRANSPORT: readonly ToolContextField[] = [
    ...USER_CONTEXT_CARRIED.map(([, field]) => field),
    ...TURN_CONTEXT_TRANSPORT,
];

/**
 * The consent half of the trusted context: the confirming turn's token and the resolved governed
 * action. Not part of the actor or the turn, so not rows of the table above — but reserved on the
 * same terms (stripped from an LLM's arguments, never a record field), and declared here once so
 * the executor's strip and record-service's data-bag strip cannot hold different lists.
 */
export const CONSENT_CONTEXT_WIRE_KEYS: readonly string[] = ['_confirmation_token', '_action_name'];

/** Every `_`-prefixed key that carries trusted context across the transport. */
export const TOOL_CONTEXT_WIRE_KEYS: readonly string[] =
    TOOL_CONTEXT_TRANSPORT.map((f) => f.wire);

/**
 * A caller's tool arguments with every reserved key gone: what any door strips before the trusted
 * context it sets is applied, since the stdio wrapper takes that context from the arguments.
 */
export function withoutToolContext(parameters: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const reserved = new Set([...TOOL_CONTEXT_WIRE_KEYS, ...CONSENT_CONTEXT_WIRE_KEYS]);
    return Object.fromEntries(Object.entries(parameters).filter(([key]) => !reserved.has(key)));
}

/**
 * `wire` → `extra` for the fields whose two names differ. Sites that normalize
 * params into `authInfo.extra` look a key up here and fall back to the key
 * itself, so a field whose names match needs no entry.
 */
export const TOOL_CONTEXT_EXTRA_MAP: Readonly<Record<string, string>> =
    Object.fromEntries(
        TOOL_CONTEXT_TRANSPORT
            .filter((f) => f.wire !== f.extra)
            .map((f) => [f.wire, f.extra]),
    );
