// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';

export const ActorTypeSchema = z.enum(['user', 'system', 'scheduled']);

// Channels are TENANT-DECLARED: a channel name references a
// declaration in the tenant's contract `channels:` section — there is NO
// platform enum. Shape-validated here (slug), reference-validated at the
// runtime seams (session create, renderer match) against the declared set.
// A channel's identifier is its `channels[].name` — an
// immutable tenant-chosen slug. `channel` is a property of party-originated
// traffic — mechanism (`conversation`), delivery (`events.*`) and intent origin
// (`source.origin`) are NOT channels.
// RESERVED channel names: mechanism/origin words (`system` is an intent origin,
// `conversation` is the mechanism, `event` is delivery) plus every name that would make an
// authorization on-path read as two things. `keys` is the config section `channels/keys` and a
// route segment under the `/channels/*` mount (`GET /channels/keys` is registered before
// `GET /channels/:channel_name`); `directives` and `bindings` are the runtime resources
// `channels/directives` and `channels/bindings` (ADR-0157). `credentials` is the path the
// section `channels/keys` had, kept reserved so that path never names a channel.
// EXACTLY the list `chk_channel_name_reserved` refuses in the DDL, and held to it by
// `sc-004-validation-enforcement`. `namespaces` and `transports` left the DDL with the
// registry routes they were reserved against, and were later removed here too — until
// then the authoring door refused two names the table stores.
export const RESERVED_CHANNEL_NAMES: ReadonlySet<string> = new Set([
    'system', 'conversation', 'event', 'credentials', 'keys', 'directives', 'bindings',
]);

/**
 * THE KEBAB IDENTIFIER, once. `ChannelNameSchema` is this PLUS the reserved-name refusal, so the
 * two differ by construction rather than by a corpus that happens to name the reserved words.
 *
 * It was once five literals — here, `schemas/channels.ts`, and three in
 * `contract-api/.../channels-registry.ts` — for one character class over four `VARCHAR(64)`
 * columns. `KEBAB_SLUG_PATTERN` is a STRING for the same reason `SLUG_PATTERN` is: it is what a
 * published `pattern` and a DDL CHECK can be compared against without re-typing either.
 */
export const KEBAB_SLUG_PATTERN = '^[a-z][a-z0-9-]*$';

export const KebabSlugSchema = z
    .string()
    // `.max(64)` because every column this judges — `contract."channels".name`, `.transport` and
    // `contract."channels/templates".template_id` — is `VARCHAR(64)`. Stated HERE rather than at
    // each seam because an unstated one is a `22001` at the insert, which is classified by nothing
    // and reaches the caller as a 500.
    .max(64)
    .regex(new RegExp(KEBAB_SLUG_PATTERN));

export const ChannelNameSchema = KebabSlugSchema
    .refine((v) => !RESERVED_CHANNEL_NAMES.has(v), {
        message: 'reserved word: this identifier is not usable as a channel_name name',
    })
    .brand<'ChannelName'>();
export type ChannelName = z.infer<typeof ChannelNameSchema>;

export const IntentStatusSchema = z.enum([
    'created',
    'validated',
    'queued',
    'executing',
    'awaiting_confirmation',
    'completed',
    'failed',
    /**
     * An action that reached a system outside Zarel and whose outcome nobody established: the request
     * was written and no answer said whether it took effect (a timeout, a dropped connection, an answer
     * that could not be read). Not `failed`, because the destination may have done it — reporting it
     * failed is what makes a person or an agent do it twice.
     */
    'unknown',
    'cancelled',
    'expired',
]);
export type IntentStatus = z.infer<typeof IntentStatusSchema>;

/**
 * WHO the intent acts as. Identity and roles only.
 *
 * It also carried `capabilities`. Censused before removal: two writers, one
 * propagator, and ZERO readers that made a decision — every capability check reads
 * the EXECUTION CONTEXT, derived per call. The envelope's copy was written beside
 * the authoritative one and consulted by nothing, which makes it a stale-able
 * duplicate of authorization data on a long-lived object: nothing forces it to be
 * re-derived, so the longer the envelope lives the more confidently it can be wrong.
 */
export const ActorContextSchema = z.object({
    actor_id: z.string().min(1),
    actor_type: ActorTypeSchema,
    roles: z.array(z.string()),
});
export type ActorContext = z.infer<typeof ActorContextSchema>;

/**
 * An intent's PROVENANCE: where it came from, how it was produced, and the facts
 * that exist only for certain productions.
 *
 * This object owns provenance completely. `confidence` and `raw_input` used to sit
 * at the intent ROOT as optionals, one level above the object that answers the same
 * question — so any intent could assert either regardless of how it was actually
 * produced. It was not hypothetical: the placeholder built when compilation FAILED
 * declared `compiler: 'llm'` and `raw_input: ''`, i.e. the one intent guaranteed not
 * to have a producer claimed the most specific producer there is.
 *
 * TWO INDEPENDENT AXES, hence four branches rather than two:
 *
 *   `origin`   decides the TRANSPORT — a party intent carries the channel it arrived
 *              on, a system intent (planner, engine fallback) structurally carries none.
 *   `compiler` decides the PRODUCTION FACTS — only an LLM reports a confidence, and
 *              only an LLM compilation is produced from a user's verbatim words.
 *
 * Collapsing them would be wrong in both directions: the flow-resume path is
 * `party` + `direct` (it acts for a party but is synthesised, so there is no turn
 * text), and an LLM-compiled system intent would carry a score with no channel.
 *
 * Every branch is strict, so a smuggled key is a PARSE ERROR rather than a silently
 * stripped one — and, because the fields now live on a branch, a construction that
 * claims the wrong producer does not compile at all.
 */
const NON_LLM_COMPILERS = z.enum(['direct', 'rule-based']);
const ConfidenceScore = z.number().min(0).max(1);

/** A human turn the LLM compiled: channel, score, and the words they typed. */
const PartyLlmSourceSchema = z.strictObject({
    origin: z.literal('party'),
    channel_name: ChannelNameSchema,
    compiler: z.literal('llm'),
    compiler_model: z.string().optional(),
    confidence: ConfidenceScore,
    raw_input: z.string().min(1),
});

/** Acting FOR a party but constructed programmatically — the flow-resume path. */
const PartyDirectSourceSchema = z.strictObject({
    origin: z.literal('party'),
    channel_name: ChannelNameSchema,
    compiler: NON_LLM_COMPILERS,
    compiler_model: z.string().optional(),
});

/** System-originated and LLM-compiled: a score, but no channel and no user text. */
const SystemLlmSourceSchema = z.strictObject({
    origin: z.literal('system'),
    compiler: z.literal('llm'),
    compiler_model: z.string().optional(),
    confidence: ConfidenceScore,
});

/** Planner, engine fallback, flow bootstrap — no transport, no score, no text. */
const SystemDirectSourceSchema = z.strictObject({
    origin: z.literal('system'),
    compiler: NON_LLM_COMPILERS,
    compiler_model: z.string().optional(),
});

export const IntentSourceSchema = z.union([
    PartyLlmSourceSchema,
    PartyDirectSourceSchema,
    SystemLlmSourceSchema,
    SystemDirectSourceSchema,
]);

export const QueryOperatorSchema = z.enum([
    'eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'contains', 'starts_with',
]);

export const QueryFilterSchema = z.object({
    field: z.string(),
    operator: QueryOperatorSchema,
    value: z.unknown(),
});

export const PaginationSchema = z.object({
    limit: z.number().int().positive().max(100).default(20),
    offset: z.number().int().nonnegative().default(0),
});


/**
 * The intent-confidence floor that applies when NOTHING declares one.
 *
 * The single last-resort default, and the only numeric confidence floor permitted
 * in the tree (a lint gate holds that). It is the tail
 * of a fall-through, not a policy: a contract declares `llm.confidence_threshold`
 * (optionally per `llm.services[]` entry) and a flow may declare its own
 * `trigger.confidence_threshold`, so the chain is
 *
 *     flow -> per-service -> global -> this constant.
 *
 * It lives here, at L0, because six copies of `0.7` previously lived in five
 * packages across BOTH planes — each locally reasonable, and nothing compared them.
 * The value is unchanged, so a contract that declares nothing behaves exactly as
 * it did before it became declarable.
 *
 * This is a DEFAULT, not a clamp. `HARD_REFUSAL_THRESHOLD_CEILING` is
 * the other kind — a fail-CLOSED ceiling a tenant must not be able to raise — and
 * that one correctly stays in code.
 */
export const DEFAULT_CONFIDENCE_THRESHOLD = 0.7;

export const BaseIntentSchema = z.object({
    intent_id: z.uuid(),
    intent_type: z.string(),
    version: z.string().default('1.0.0'),
    tenant_name: z.string().min(1),
    actor: ActorContextSchema,
    session_id: z.string().optional(),
    correlation_id: z.string().optional(),
    timestamp: z.iso.datetime(),
    expires_at: z.iso.datetime().optional(),
    payload: z.record(z.string(), z.unknown()),
    // `confidence` and `raw_input` are NOT here: they are provenance, and provenance
    // has exactly one owner. See `IntentSourceSchema`.
    source: IntentSourceSchema,
});

export const ValidationErrorSchema = z.object({
    code: z.string(),
    field: z.string().optional(),
    message: z.string(),
    suggestion: z.string().optional(),
});
export type ValidationError = z.infer<typeof ValidationErrorSchema>;

export const ValidationResultSchema = z.object({
    valid: z.boolean(),
    intent: BaseIntentSchema.optional(),
    errors: z.array(ValidationErrorSchema).optional(),
});
export type ValidationResult = z.infer<typeof ValidationResultSchema>;

export function createTimestamp(): string {
    return new Date().toISOString();
}
