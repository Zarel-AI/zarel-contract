// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * LLM-orchestrator port interfaces
 *
 * Ports define what the domain needs from the outside world.
 * Infrastructure adapters implement these interfaces.
 */

import { z } from 'zod';
import { DomainError, declared } from '@zarel-ai/core';
import type { McpToolInputRuntime, McpToolOutputRuntime } from './type-modules/mcp-server.js';
import type {
    ExecutionContext,
    ExecutionResult,
    CompilationContext,
    ConversationTurn,
    Session,
    FormattedResponse,
    ResponseFormatterContext,
    ConversationSessionRecord,
    ConversationTurnRecord,
    ConversationActionRecord,
    ConversationSessionWithTurns,
    SessionPersistOutcome,
    McpServerDeclarationRuntime,
    GeneratedResponse,
} from './type-modules/index.js';
import type { UserContext } from './types/permission.js';
import type { ConversationScope } from './types/llm-service.js';
import type { RefusalWords } from './types/validation-violation.js';
import type { CallBudget } from './llm-usage.js';

// ============================================================================
// LLM CLIENT PORT
// ============================================================================

/**
 * One compile call. The model reads the person's words only from `context.session_history`, whose
 * last turn is the inbound one, so no second field can carry the same text.
 */
export interface LLMCompilationRequest {
    context: CompilationContext;
    system_prompt: string;
}

/**
 * A compile whose history does not end on the person's turn: sent, it would carry no message, or answer
 * an earlier one, or hand the provider an assistant prefill.
 */
export class NoInboundTurnError extends DomainError {
    constructor(lastRole: ConversationTurn['role'] | undefined) {
        super('VALIDATION_ERROR', 'a compile\'s history must end on the inbound user turn', { last_role: declared(lastRole ?? 'none') });
        this.name = 'NoInboundTurnError';
    }
}

/** The turn a compile answers: the last of its history, which must be the person's. */
export function inboundTurnOf(history: ReadonlyArray<ConversationTurn>): ConversationTurn & { readonly role: 'user' } {
    const last = history.at(-1);
    if (last?.role !== 'user') throw new NoInboundTurnError(last?.role);
    return last as ConversationTurn & { readonly role: 'user' };
}

// Zod schema for runtime validation of LLM responses
export const AdditionalIntentSchema = z.object({
    intent_type: z.string().min(1, 'intent_type must not be empty'),
    payload: z.record(z.string(), z.unknown()),
    confidence: z.number().min(0).max(1),
});

export const LLMCompilationResponseSchema = z.object({
    intent_type: z.string().min(1, 'intent_type must not be empty'),
    payload: z.record(z.string(), z.unknown()),
    // OPTIONAL, and deliberately NOT defaulted. It carried
    // `.default(0.5)`, which manufactured a score the classifier never produced:
    // "scored 0.5" and "not scored" became the same value at the exact place a
    // threshold decision reads it, and `resolveFlowIntent`'s `unscored` refusal was
    // consequently unreachable on the LLM path. Its sibling `AdditionalIntentSchema`
    // above has always required the field — the asymmetry is what let a fabricated
    // 0.5 into the `Math.min` over merged intents alongside genuine scores.
    //
    // Absence is now representable, and every reader decides what it means at its
    // own site rather than having it decided once, invisibly, here.
    confidence: z.number().min(0).max(1).optional(),
    // Normalize null → undefined on input while keeping the key optional in the
    // inferred type. A trailing `.transform()` instead makes zod 4 infer these
    // as required-but-maybe-undefined keys, which would force every literal
    // constructing an LLMCompilationResponse to spell out `key: undefined`.
    reasoning: z.preprocess(v => v ?? undefined, z.string().optional()),
    clarification_needed: z.preprocess(v => v ?? undefined, z.boolean().optional()),
    clarification_prompt: z.preprocess(v => v ?? undefined, z.string().optional()),
    additional_intents: z.preprocess(v => v ?? undefined, z.array(AdditionalIntentSchema).optional()),
    // How many further intents the model sent that did not validate and were dropped by the provider
    // adapter. Set by the adapter alone: a caller that stages a batch refuses it rather than
    // stage the part that did validate.
    dropped_additional_intents: z.preprocess(v => v ?? undefined, z.number().int().positive().optional()),
});

// Type inferred from schema (single source of truth)
export type LLMCompilationResponse = z.infer<typeof LLMCompilationResponseSchema>;

/**
 * The CONSUMER's compile port. It takes no budget: a consumer never meters. What it holds inside a
 * turn is the turn's service chain, which binds the turn's `CallBudget` to a provider client,
 * so every call a consumer makes is charged without the consumer naming the budget.
 */
export interface ILLMClient {
    compile(request: LLMCompilationRequest): Promise<LLMCompilationResponse>;
}

// ============================================================================
// LLM RESPONSE CLIENT PORT
// ============================================================================

/** The CONSUMER's free-text port (see `ILLMClient`). */
export interface ILLMResponseClient {
    generateResponse(prompt: string): Promise<string>;
}

/**
 * The CONSUMER's reply port (see `ILLMClient`): the reply a person is shown, already in its shape.
 * A provider client holds the call to that shape where its provider can, and an answer that is not
 * that shape is never a reply: it is the provider failing the call, which moves the turn to its
 * next service like an outage.
 */
export interface ILLMReplyClient {
    generateReply(prompt: string): Promise<GeneratedResponse>;
}

// ============================================================================
// LLM PROVIDER PORT
// ============================================================================

/**
 * What a PROVIDER client implements: the same three calls, each with a REQUIRED `CallBudget` it
 * reserves against before it sends and settles after. Required,
 * so a provider call with nothing to spend against does not compile; and a provider client is not
 * assignable to a consumer port (its methods take one more required argument), so no consumer can
 * hold one directly and skip the budget.
 */
export interface LlmProviderClient {
    compile(request: LLMCompilationRequest, budget: CallBudget): Promise<LLMCompilationResponse>;
    generateResponse(prompt: string, budget: CallBudget): Promise<string>;
    generateReply(prompt: string, budget: CallBudget): Promise<GeneratedResponse>;
}

// ============================================================================
// MCP EXECUTOR PORT
// ============================================================================

/** What a native MCP call answered: its result, or its failure and, for a write a rule refused, that rule's words. */
export interface McpCallOutcome {
    readonly success: boolean;
    readonly result?: unknown;
    readonly error?: string;
    readonly violation?: RefusalWords;
}

export interface IMCPExecutor {
    call(
        tool_name: string,
        parameters: Record<string, unknown>,
        context: ExecutionContext,
    ): Promise<McpCallOutcome>;

    listTools(tenant_name: string): Promise<string[]>;
}

// ============================================================================
// EXTERNAL MCP CLIENT PORT
// ============================================================================

/**
 * Discriminated-union result returned by `IExternalMcpClient.callTool`.
 * `status: 'success'` carries the opaque result; `status: 'failure'` carries
 * a classified `summary` that is tenant-safe — never raw provider error text.
 */
export type ExternalMcpFailureClassification =
    | 'timeout'
    | 'transport'
    | 'upstream_error'
    | 'unauthorized'
    | 'malformed_response'
    /**
     * The server's advertised `inputSchema` or `outputSchema` for the tool is not the one the contract
     * declares. Refused before the call is written, so nothing reached the server.
     */
    | 'declaration_mismatch'
    /** The tool itself answered that it did not do it (`isError`): an answer, so the outcome is known. */
    | 'tool_refused'
    /**
     * A person-run server (`auth.as: person`, ADR-0152 D4) and a person who holds no delegation for
     * it: refused before the session opens, so nothing reached the server, not even the tool listing.
     */
    | 'delegation_missing'
    /**
     * The declaration no longer runs as the principal the gate admitted the call as (its `auth.as`
     * changed in between): refused before any client is chosen, so nothing reached the server.
     */
    | 'principal_changed';

/**
 * What a failed call establishes about the destination: `failed` when nothing reached it or it
 * answered that it did not act, `unknown` when the request was written and no answer said whether
 * it took effect. Decided by the PHASE the failure happened in and what it was, never by its text.
 */
export type ExternalMcpOutcome = 'failed' | 'unknown';

export interface ExternalMcpInvocationSuccess {
    readonly status: 'success';
    readonly result: unknown;
    readonly duration_ms: number;
}

export interface ExternalMcpInvocationFailure {
    readonly status: 'failure';
    readonly classification: ExternalMcpFailureClassification;
    readonly outcome: ExternalMcpOutcome;
    readonly duration_ms: number;
    readonly summary: string;
    readonly retryable: boolean;
}

export type ExternalMcpInvocationResult =
    | ExternalMcpInvocationSuccess
    | ExternalMcpInvocationFailure;

/** The parts of a tool's declaration its server's advertised schemas are compared with. */
export interface ExternalToolShape {
    readonly inputs: ReadonlyArray<McpToolInputRuntime>;
    readonly outputs: ReadonlyArray<McpToolOutputRuntime>;
}

/**
 * Outbound connection to one external MCP server for one tenant.
 * Concrete implementations wrap @modelcontextprotocol/sdk Client.
 */
export interface IExternalMcpClient {
    /**
     * Call `toolName` as the contract declares it: `declared.inputs` are its arguments, which the
     * server's advertised `inputSchema` is compared with before the call is written, and
     * `declared.outputs` the members of its answer, which its advertised `outputSchema` is compared with.
     */
    callTool(
        toolName: string,
        parameters: Readonly<Record<string, unknown>>,
        declared: ExternalToolShape,
        /**
         * The person's presence on the turn this call belongs to (ADR-0152 D3), handed to the token
         * source of THIS call alone: a person-run client never obtains a token afresh with the
         * proof of an earlier call. `undefined` for a tenant-run call, or a turn that carries none.
         */
        proof: PersonProof | undefined,
    ): Promise<ExternalMcpInvocationResult>;

    /** Close the underlying transport. Idempotent. */
    close(): Promise<void>;
}

/**
 * Why no bearer token was handed over for a declaration.
 *
 * - `not_stored` — the tenant has no live `mcp_server` secret for the namespace.
 * - `origin_mismatch` — one is stored, but for another origin than the declaration's `url` names
 *   now: the URL changed after the token was written, and the token is not sent to a host its
 *   writer never chose.
 * - `unreadable` — a stored secret whose blob does not have the shape the writer produces.
 * - `person_run` — the declaration runs as each person (`auth.as: person`, ADR-0152 D4): no tenant
 *   secret is ever handed over for it, whatever is stored under its namespace.
 */
export type ExternalMcpCredentialRefusal = 'not_stored' | 'origin_mismatch' | 'unreadable' | 'person_run';

export type ExternalMcpCredentialResolution =
    | { readonly ok: true; readonly bearerToken: string }
    | { readonly ok: false; readonly reason: ExternalMcpCredentialRefusal };

/**
 * The bearer token for ONE tenant's declaration, resolved before every call.
 *
 * It takes the tenant and the whole declaration because both are the binding: the secret is the
 * tenant's own (`runtime.secrets`, kind `mcp_server`, named by the namespace) and it is bound to
 * the origin of the URL it was written for. Nothing a contract says can select another tenant's
 * credential, and a URL changed afterwards gets no token.
 */
export interface IExternalMcpCredentialResolver {
    resolve(tenantName: string, declaration: McpServerDeclarationRuntime): Promise<ExternalMcpCredentialResolution>;
}

/**
 * What proves, inside the shard, that a person is present on the turn that calls a person-run server
 * (ADR-0152 D3): their own runtime token, as the request that carries the turn presented it. Handed
 * only to the tenant's identity provider, which verifies it and mints that person's subject token
 * for a token exchange; never sent out of the shard, never stored.
 *
 * The token is held in a closure and read only through `reveal()`, so a context that carries a proof
 * serialises and prints as the person alone: a log line or a stashed context cannot leak it. The one
 * constructor is the runtime's (`personProofOf`, `@zarel-ai/contract-runtime/mcp`).
 */
export interface PersonProof {
    /** The person the token names (its `user_name`): a proof is used only for this person's calls. */
    readonly person: string;
    /** The token itself, for the one call that hands it to the identity provider. */
    reveal(): string;
}

/**
 * The token of ONE person for a person-run declaration (`auth.as: person`, ADR-0152 D2–D4), resolved
 * before every request of that person's client: a token the third party's authorization server
 * issued for that person, never a tenant credential and never a token a Zarel verifier accepts. A
 * person with none is `delegation_missing`.
 *
 * `proof` is the person's presence on the turn that asked, when the turn has one: what a form that
 * obtains a token afresh (`token_exchange`) needs, and what a token already held does not.
 */
export interface IExternalMcpDelegationResolver {
    resolve(
        tenantName: string,
        declaration: McpServerDeclarationRuntime,
        person: string,
        proof: PersonProof | undefined,
    ): Promise<ExternalMcpDelegationResolution>;
}

/**
 * A person's token, or why there is none. Its one refusal is its own, never a tenant secret's: a
 * person-run call without a delegation is a refusal the verdict records (`rejected`,
 * `delegation_missing`), not a credential fault.
 */
export type ExternalMcpDelegationResolution =
    | { readonly ok: true; readonly bearerToken: string }
    | { readonly ok: false; readonly reason: 'delegation_missing' };

/**
 * Where a client's token comes from, asked before every call with that call's proof: the tenant's
 * secret (which reads no proof) or one person's delegation.
 */
export type ExternalMcpTokenSource = (proof: PersonProof | undefined) => Promise<ExternalMcpCredentialResolution | ExternalMcpDelegationResolution>;

/**
 * Whom an admitted external call is sent as (ADR-0152 D1, D4), decided by the gate that admitted it:
 * the tenant's one shared principal, or the person the call is for — whose own client and token it
 * travels with, and no one else's.
 */
export type ExternalCallPrincipal =
    | { readonly as: 'tenant' }
    | { readonly as: 'person'; readonly person: string };

/**
 * Construction-time errors returned by `IExternalMcpClientFactory.createClient`.
 * Using a discriminated union. A missing credential is not one of them: the credential is resolved
 * per call, so a token stored or rotated after the client was built is the one sent.
 */
export type ExternalMcpClientConstructionError =
    | { readonly kind: 'unsupported_transport'; readonly transport: string }
    | { readonly kind: 'invalid_url'; readonly url: string; readonly reason: string };

/**
 * Factory for IExternalMcpClient. Implementations live in
 * `@zarel-ai/external-mcp-client` (runtime/packages/external-mcp-client). The factory is pure — it returns
 * a `Result`-shaped object rather than throwing.
 */
export interface IExternalMcpClientFactory {
    /**
     * `credential` is asked before every call the client makes: the tenant's secret for an
     * `as: tenant` declaration, one person's delegation for an `as: person` one. The caller picks it,
     * so a client never holds a source of the other principal's token, and the tenant the token is
     * the tenant's or the person's in is bound by the source, not passed beside it.
     */
    createClient(
        declaration: McpServerDeclarationRuntime,
        credential: ExternalMcpTokenSource,
    ): { ok: true; client: IExternalMcpClient } | { ok: false; error: ExternalMcpClientConstructionError };
}

// ============================================================================
// SESSION STORE PORT
// ============================================================================

/** Who a session belongs to, and who a status flip is attributed to (for audit). */
export interface SessionActor {
    tenant_name: string;
    user_name: string;
}

/**
 * A session's full identity. `session_key` is CLIENT-CHOSEN and unique only
 * within a tenant — the durable row's PK is (tenant_name, session_key) — so a
 * bare key does not identify a session and must never be used to address one.
 */
export interface SessionRef extends SessionActor {
    session_key: string;
}

/**
 * A session this store holds, with when it was last active — what the idle sweep decides on. Read
 * from the store's own copy, so the sweep never has to `get` (which revalidates against the row and
 * may re-hydrate) a session merely to learn how long it has been quiet.
 */
export interface HeldSessionRef extends SessionRef {
    readonly last_activity: Date;
}

/**
 * What a session store writes in: a declared write's boundary. It names no database, so a durable store narrows
 * `write` to its own scope type, and a caller can hand it only a real boundary: the statements run as the write's one
 * transaction, its key inserted first, and it resolves once committed.
 */
export interface SessionWriteBoundary {
    readonly actor: UserContext;
    readonly holdsKey: boolean;
    write<T>(work: (scope: unknown) => Promise<{ readonly value: T; readonly wrote: boolean; readonly createdRef?: string | number }>): Promise<T>;
}

/**
 * Session storage. Every operation carries the tenant, and `keys()` yields
 * identities rather than bare keys, so no caller can address a session it did
 * not name — stores are process-global, and a mis-attributed session yields a
 * correctly-RLS-scoped write to the WRONG tenant, which no database-level
 * control can catch. Implementations key their maps by `sessionIdentity()`;
 * the isolation property is a consequence of the addressing scheme, not a
 * check each implementation must remember to perform.
 */
export interface ISessionStore {
    /**
     * The plane every session of this store lives on, set by the composition that builds it: the
     * runtime plane's store is `'runtime'`, the contract assistant's `'contract'`. A session is created
     * and hydrated with it, so no session carries a plane no composition chose.
     */
    readonly scope: ConversationScope;
    /** `tenant_name` scopes the lookup AND, for durable stores, the RLS hydration. */
    get(key: string, tenant_name: string): Promise<Session | undefined>;
    /**
     * The tenant comes from `session.tenant_name`, which the caller has already proven. A durable
     * store may write in the background; `persisted` is how a caller learns the write landed.
     */
    set(key: string, session: Session): Promise<void>;
    /**
     * Resolves once every write `set` queued for this session has landed in durable storage, and
     * REJECTS if the last of them failed. It is the explicit durability boundary: a turn awaits it
     * before anything acts on the user's turn and again before the turn is answered, so no turn is
     * answered that the store did not keep. A store that holds sessions only in memory resolves at
     * once.
     */
    persisted(key: string, session: Session): Promise<void>;
    /**
     * KEEPS the person's turn with the answer kept `pending` beside it: what `set` then `persisted` does, but as
     * the one transaction of the write `boundary` carries out, so the write's `Idempotency-Key` is inserted first in
     * it and committed with the turns or not at all. Resolves once committed, and rejects with why the keep failed
     * (as `persisted` does), the key then held by nothing. A keep that loses to another writer of the row is re-based
     * and written again, bounded, each attempt a transaction of the boundary that rolled the last back. A store that
     * holds sessions only in memory has no transaction, and keeps in memory.
     *
     * `boundary` is the plane's write boundary, which a durable store narrows to its own type: this package names
     * no database, so it names only what the store reads of it.
     */
    keepTurn(key: string, session: Session, boundary: SessionWriteBoundary): Promise<void>;
    /**
     * CREATES a session with no turns as the one transaction of a declared write's `boundary`: its row is the
     * boundary's statement, so the write's key is inserted first in it and kept with the session it made. `false` when the
     * key names a session already there: nothing is written and no key is held, so the retry runs. The copy is the store's
     * only once committed. A store that holds sessions only in memory has no transaction, and keeps in memory.
     */
    createSession(key: string, session: Session, boundary: SessionWriteBoundary): Promise<boolean>;
    /**
     * Runs one conversation turn of this session at a time, in arrival order. The store hands every
     * request on a session the same copy, so two turns running at once would write each other's
     * turns, consume each other's durability answers and reason over an interleaved history. Within
     * one process a turn waits for the one before it; across processes the session row's
     * compare-and-set and the delivery ledger's key decide.
     */
    withTurn<T>(key: string, tenant_name: string, turn: () => Promise<T>): Promise<T>;
    /**
     * This process is working the session's `pending` turn `turnNumber`, so the store keeps its lease
     * renewed until the returned release is called. A lease that lapses is a process that is gone, and the
     * turn is settled `failed`. A store that holds sessions only in memory has no lease to keep.
     */
    holdPending(key: string, session: Session, turnNumber: number): () => void;
    /**
     * User-initiated clear. The actor is supplied rather than derived: a durable
     * store attributes the status flip to it for audit, and deriving it by
     * parsing the key is what let one tenant flip another tenant's row.
     */
    delete(key: string, actor: SessionActor): Promise<void>;
    /** Mark a session as timed-out (distinct from user-initiated clear). */
    expire(key: string, actor: SessionActor): Promise<void>;
    keys(): Promise<HeldSessionRef[]>;
}

// ============================================================================
// RESPONSE FORMATTER PORT
// ============================================================================

export interface IResponseFormatter {
    format(
        result: ExecutionResult,
        context?: ResponseFormatterContext,
    ): Promise<FormattedResponse> | FormattedResponse;
}

// ============================================================================
// CONVERSATION SESSION REPOSITORY PORT
// ============================================================================

export interface IConversationSessionRepository {
    /**
     * THE write of a session row and the turns it gained, in one transaction. With
     * `expectedVersion`, the row is updated only if it is still at that version; without it, the row
     * is created and must not exist. A turn is inserted with its egress directive, and announced
     * (`conversation.turn_created`) once the transaction commits. There is no other way to write a
     * session's content, so no writer can bypass the compare-and-set.
     *
     * `settles`: turns the row already holds `pending`, each settled in the same transaction to
     * the state and body it carries. A settled turn is announced, and sends its egress directive, at
     * its settle, never at its pending insert. One the row no longer holds pending refuses the write.
     */
    persistSession(
        userContext: UserContext,
        session: ConversationSessionRecord,
        newTurns: readonly ConversationTurnRecord[],
        expectedVersion: number | undefined,
        settles?: readonly ConversationTurnRecord[],
    ): Promise<SessionPersistOutcome>;
    /** {@link persistSession} creating the session, as the one transaction of a declared write's `boundary`; `{ persisted: false }` when the row exists. */
    createSession(boundary: SessionWriteBoundary, session: ConversationSessionRecord): Promise<SessionPersistOutcome>;
    /**
     * {@link persistSession} as the one transaction of a declared write's `boundary`: the row at
     * `expectedVersion`, never created, and the turns, with the write's key inserted first in it. A row that
     * is not at the version resolves `{ persisted: false }` with the transaction rolled back, key and all, so the
     * caller re-reads and writes again in a later `write` of the same boundary. Announced once committed.
     */
    persistSessionIn(
        boundary: SessionWriteBoundary,
        session: ConversationSessionRecord,
        newTurns: readonly ConversationTurnRecord[],
        expectedVersion: number,
        settles?: readonly ConversationTurnRecord[],
    ): Promise<SessionPersistOutcome>;
    /**
     * The turns of this session still `pending` hold their lease a while longer, because the
     * process working them is alive. Only the turns still pending are touched.
     */
    renewPendingTurns(userContext: UserContext, sessionKey: string, turnNumbers: readonly number[]): Promise<void>;
    /** The row's current version, or `undefined` when there is no row — the cheap revalidation. */
    /** The reads below ask as an ACTOR, each in one short declared read of theirs. */
    getSessionVersion(actor: UserContext, sessionKey: string): Promise<number | undefined>;
    getSession(actor: UserContext, sessionKey: string): Promise<ConversationSessionRecord | undefined>;
    markSessionStatus(userContext: UserContext, sessionKey: string, status: string): Promise<void>;
    getTurns(actor: UserContext, sessionKey: string, limit?: number): Promise<ConversationTurnRecord[]>;
    recordAction(userContext: UserContext, action: ConversationActionRecord): Promise<void>;
    getActionsForSession(actor: UserContext, sessionKey: string): Promise<ConversationActionRecord[]>;
    getSessionWithTurns(actor: UserContext, sessionKey: string): Promise<ConversationSessionWithTurns | undefined>;
}
