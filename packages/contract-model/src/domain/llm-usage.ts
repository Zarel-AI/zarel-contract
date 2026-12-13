// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * LLM token-usage value object + the budget a provider call spends against.
 *
 * Token usage is an OUTPUT of every LLM provider call (the SDK returns it alongside the
 * completion). It is charged to the turn's ceiling at the provider boundary, where the request
 * body is known, through a `CallBudget` that is a REQUIRED argument of every provider method:
 * reserve an upper bound before sending, settle the reported usage after. The concrete turn
 * budget lives in `cognitive-engine`, beside the governor that builds it.
 */

import { DomainError, type DomainErrorContext } from '@zarel-ai/core';
import { z } from 'zod';

// Validate the normalized usage shape at the provider boundary.
export const LlmUsageSchema = z.object({
    prompt_tokens: z.number().int().nonnegative().default(0),
    completion_tokens: z.number().int().nonnegative().default(0),
    total_tokens: z.number().int().nonnegative().default(0),
});

export type LlmUsage = z.infer<typeof LlmUsageSchema>;

/**
 * Build a validated `LlmUsage` from a provider's reported counts. Providers
 * report token counts inconsistently — some omit a combined total. When
 * `total_tokens` is absent (or zero while the parts are non-zero), it is
 * derived as `prompt + completion` so the meter always has an authoritative
 * total. Negative / non-finite inputs are clamped to 0 via the schema.
 */
export function makeLlmUsage(input: {
    prompt_tokens?: number | null;
    completion_tokens?: number | null;
    total_tokens?: number | null;
}): LlmUsage {
    const prompt = sanitizeCount(input.prompt_tokens);
    const completion = sanitizeCount(input.completion_tokens);
    const reported = sanitizeCount(input.total_tokens);
    const total = reported > 0 ? reported : prompt + completion;
    return LlmUsageSchema.parse({
        prompt_tokens: prompt,
        completion_tokens: completion,
        total_tokens: total,
    });
}

function sanitizeCount(value: number | null | undefined): number {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        return 0;
    }
    return Math.floor(value);
}

/** The codes of a ceiling's refusals. */
export type CeilingRefusalCode = 'CONVERSATION_TURN_LIMIT' | 'CONVERSATION_TOKEN_LIMIT';

/**
 * What `CallBudget.reserve` throws when a call does not fit under a ceiling. Every refusal
 * a governor raises extends it, so a consumer that handles provider failures can tell a ceiling
 * from a broken provider: `isCeilingRefusal` lets it through, because the turn is answered with the
 * refusal and not with whatever the consumer would degrade to.
 */
export abstract class CeilingRefusal extends DomainError {
    public readonly ceilingRefusal = true as const;
    declare public readonly code: CeilingRefusalCode;

    protected constructor(code: CeilingRefusalCode, context: DomainErrorContext) {
        super(code, 'a conversation limit was reached', context);
    }
}

export function isCeilingRefusal(error: unknown): error is CeilingRefusal {
    return error instanceof CeilingRefusal;
}

/**
 * The provider answered that it does not serve the model a call named. The provider is
 * the authority on which models exist, so there is no catalogue of model ids to check against
 * first: its answer that it does not serve the model is the fact, read by each client from the
 * provider's own signal, and it means the contract names a model to fix. The turn is not
 * moved to another service: a move would hide a defect the tenant has to fix, which an outage is not
 * (`ProviderUnavailable`).
 *
 * `message` is what any caller may read; `detail` names the model and the provider, for a caller
 * the door lets read the tenant's configuration — an identified caller, never an anonymous party,
 * the same line the door draws for the service name. `cause` is the provider's own error.
 */
export class ModelUnavailable extends DomainError {
    public readonly detail: string;

    public constructor(public readonly provider: string, public readonly model: string, cause?: unknown) {
        super('MODEL_UNAVAILABLE', 'The LLM service names a model its provider does not serve', {}, cause === undefined ? undefined : { cause });
        this.name = 'ModelUnavailable';
        this.detail = `model \`${model}\` is not served by \`${provider}\``;
    }
}

export function isModelUnavailable(error: unknown): error is ModelUnavailable {
    return error instanceof ModelUnavailable;
}

/**
 * What the last attempt on a service met: the status the provider answered with, no answer, a reply
 * that is not the reply's shape, or an answer the provider cut off at the call's bound
 * (`answer_cut_off`), neither of which an attempt on the same service retries.
 */
export type ProviderOutage = number | 'unanswered' | 'unusable_reply' | 'answer_cut_off';

/**
 * The attempts on one service are spent and the provider never gave a usable answer: a 408, a 429, a
 * 5xx, or a transport that failed, or a reply to a person that is not the reply's shape.
 * It says nothing about the contract, so before the turn acts it moves the turn to the next
 * service.
 *
 * Only the turn's service calls read it (`TurnServiceCalls`): they move the turn; with no service
 * left before the turn acted they raise `NoServiceAnswered`, and after it acted `clientError`. A
 * consumer with a result to render degrades over either; one with nothing true to show lets
 * `NoServiceAnswered` through (`answersTheTurn`). An embedding call has no such caller and meets this class
 * itself, and its consumer falls through as it does on any failure: that service is not the turn's.
 */
export class ProviderUnavailable extends Error {
    public constructor(
        public readonly provider: string,
        public readonly model: string,
        public readonly outage: ProviderOutage,
        /** The error the client raised on its last attempt. */
        public readonly clientError: unknown,
    ) {
        super('The provider did not serve the call', { cause: clientError });
        this.name = 'ProviderUnavailable';
    }
}

export function isProviderUnavailable(error: unknown): error is ProviderUnavailable {
    return error instanceof ProviderUnavailable;
}

/**
 * Every service a turn could stand on failed its call, before the turn acted: the turn's
 * service walk is spent, on outages, on replies that were not the reply's shape, or on both. One
 * class for every cause, so the turn answers one code; what each service met is in the log, with its
 * provider, model and outage, never the text a provider answered.
 *
 * Raised only by the turn's service calls (`TurnServiceCalls`), in place of the last service's own
 * error, which is its `cause`. A consumer that has something true to show degrades over it as over
 * any provider failure: a reply about a result is rendered without the model, and the hard-refusal
 * tier fails closed to the tenant's control message. One that has not — a soft topic classifier, a
 * planner, the compilation — lets it through (`answersTheTurn`): the walk is spent, so every
 * later call of the turn fails the same way at once, and a fallthrough or a compilation reported as
 * failed would only reach a reply about nothing. Where nothing degraded over it, it is
 * the turn's answer: a failed turn, whose assistant turn is `failed` and holds the code, no reply.
 */
export class NoServiceAnswered extends DomainError {
    public constructor(cause: unknown) {
        super('NO_LLM_SERVICE_ANSWERED', 'No LLM service of the turn answered its call', {}, { cause });
        this.name = 'NoServiceAnswered';
    }
}

export function isNoServiceAnswered(error: unknown): error is NoServiceAnswered {
    return error instanceof NoServiceAnswered;
}

/**
 * A compilation threw something that is neither the turn's own answer nor a model answering outside the
 * protocol (`CompilationOffProtocol`), so no intent came of it (2026-11-11). Not an outage, so the turn does not move to another service (a
 * compiled intent that will not parse is the model's, not the provider's), and nothing acted, so the
 * turn has nothing true to show. It is a failed turn, its assistant turn `failed` with no reply, answered with
 * this code, which each surface words in its own locales: until then a second model call was handed
 * the compiler's diagnostic and wrote a reply around it, "a temporary problem, nothing was changed",
 * which no one could check, and the failure reached no log. `cause` is the compiler's own error.
 */
export class IntentNotCompiled extends DomainError {
    public constructor(cause: unknown) {
        super('INTENT_NOT_COMPILED', 'The turn\'s message compiled to no intent', {}, { cause });
        this.name = 'IntentNotCompiled';
    }
}

export function isIntentNotCompiled(error: unknown): error is IntentNotCompiled {
    return error instanceof IntentNotCompiled;
}

/**
 * A service answered the turn's compilation OUTSIDE THE PROTOCOL: prose with no tool call, no
 * JSON object, no text at all, or an emitted shape the schema refuses. The model chose not to emit an
 * intent, which is not a fault of the transport, of the bound or of the provider, so it is no
 * `InfrastructureError` and no outage. The compiler resolves it as a clarification that carries none
 * of the model's text (`docs/policies/contracts.md` §9), because that text never passed the reply's
 * held shape; every other throw of a compilation stays `IntentNotCompiled`. `cause` is the parser's own
 * refusal, for the operator's log.
 */
export class CompilationOffProtocol extends Error {
    public constructor(cause?: unknown) {
        super('The model answered the compilation outside the protocol', { cause });
        this.name = 'CompilationOffProtocol';
    }
}

export function isCompilationOffProtocol(error: unknown): error is CompilationOffProtocol {
    return error instanceof CompilationOffProtocol;
}

/**
 * A provider failure a consumer must NOT degrade over, because the turn is answered with it: a
 * ceiling that refused the call, a model the provider does not serve, or every service of the turn
 * spent before it acted. A consumer that turns other provider failures into a fallback (a
 * classifier failing closed, a planner deferring, a compilation reported as failed) lets these
 * through. A consumer with an answer that needs no model does not let `NoServiceAnswered` through:
 * a reply about a result renders it without the model, and the hard-refusal tier fails closed to the
 * tenant's control message.
 */
export function answersTheTurn(error: unknown): error is CeilingRefusal | ModelUnavailable | NoServiceAnswered {
    return isCeilingRefusal(error) || isModelUnavailable(error) || isNoServiceAnswered(error);
}

/**
 * One provider call's hold on a turn's ceiling, taken before the call is sent.
 *
 * Exactly one of the two is called, once: `settle` when the provider reported what the call used,
 * `release` when the call failed before it did. A reservation is never left standing.
 */
export interface BudgetReservation {
    /** Charge what the call used; the rest of the reserved bound is refunded. */
    settle(usage: LlmUsage): Promise<void>;
    /** The call failed before the provider reported usage: refund the whole bound. */
    release(): Promise<void>;
}

/**
 * What a provider call spends against. A REQUIRED argument of
 * every provider method, so a call with nothing to spend against does not compile.
 *
 * `reserve(bound)` either holds `bound` tokens on every window the turn is fenced to, or throws the
 * turn's limit refusal without sending anything. The bound is an UPPER bound on what the call can
 * use (`callBound`), which is what makes a ceiling impossible to pass rather than merely checked.
 */
export interface CallBudget {
    reserve(bound: number): Promise<BudgetReservation>;
}

/**
 * How a turn's consumers that build their own provider client reach the turn's service: a
 * call is handed the service to send to and the budget that charges that service. It runs again on
 * the next service when an outage moves the turn, so a consumer holds no service name of its own
 * that a move would leave stale.
 */
export interface TurnServiceCalls {
    send<R>(call: (serviceName: string, budget: CallBudget) => Promise<R>): Promise<R>;
}

/**
 * An upper bound, in tokens, on what one provider call can use: the UTF-8 byte length of the
 * request body as sent, plus the most it may generate. Every text tokenizer emits at most one token
 * per byte of what it reads, so no tokenizer and no second round trip is needed, and the bound holds
 * for every provider. It over-reserves (a token is usually several bytes); the settle refunds the
 * difference, so the only cost is that a call whose bound does not fit near the ceiling is refused.
 */
const UTF8 = new TextEncoder();

export function callBound(body: string, maxOutputTokens: number): number {
    return UTF8.encode(body).length + Math.max(0, Math.floor(maxOutputTokens));
}

/**
 * A budget that holds nothing and refuses nothing — a TEST DOUBLE, which production source may not
 * import: a provider call outside a governed turn is a spend no ceiling sees, which is the defect
 * the required `CallBudget` argument exists to make impossible.
 */
export const UNBOUNDED_CALL_BUDGET_FOR_TESTS: CallBudget = {
    async reserve(): Promise<BudgetReservation> {
        return {
            async settle(): Promise<void> { /* intentionally inert */ },
            async release(): Promise<void> { /* intentionally inert */ },
        };
    },
};
