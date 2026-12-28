// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
import { z } from 'zod';
import { CurrencyCodeSchema } from '../field-types/constraint-schemas.js';
import { ChannelNameSchema, DEFAULT_CONFIDENCE_THRESHOLD } from '../schemas/intent-foundation.js';
import { modelDirected } from '../schemas/text-kind.js';
import type { CapMeasure, CapScope, CapWindow } from '../domain/types/tenant-contract.js';
import { SlugSchema } from './common.js';
import { PolicyRoleSchema } from './reserved-roles.js';
import { PaymentServiceNameSchema } from './payment-transition-schemas.js';

// ============================================================================
// RUNTIME CONFIG SCHEMA
// ============================================================================

/**
 * A model provider's id, as its registry spells it (`llm.services[].provider` and `embeddings.services[].provider`). Which
 * ids exist is the composition's installed registry, judged where a publish persists the section, never here: the
 * contract names no provider, as it names no payment provider or transport.
 */
export const ModelProviderNameSchema = z.string()
    .regex(/^[a-z][a-z0-9-]*$/, 'must match ^[a-z][a-z0-9-]*$').min(1).max(32);

/**
 * One item in `llm.services[]`.
 * `priority` (lower = higher preference) drives default-service selection.
 * `temperature` / `max_tokens` are per-service values with a declared default: 0.1 and 4096,
 * the values every provider adapter's own config used when they were absent, so an absent key and the written
 * default are the same call.
 */
/**
 * The name of a model-provider service declaration.
 *
 * Mirrors the `name ~ '^[a-z][a-z0-9_-]*$'` CHECK carried by BOTH
 * `contract."llm/services"` and `contract."embeddings/services"`. Not
 * `SlugSchema`, which forbids the dash the DDL allows — a narrower parser would
 * reject names the database accepts.
 */
export const ModelServiceNameSchema = z.string()
    .regex(/^[a-z][a-z0-9_-]*$/, 'must match ^[a-z][a-z0-9_-]*$').min(1).max(64);

/**
 * What a service may spend in a UTC day or month (spec 20261209-183323): the owner's cap, which a product limit for
 * the service clamps. Tenant-wide, so it names no `scope`; tokens only, because a turn that moves spends on two
 * services and only its tokens are the service's.
 */
export const LlmServiceCapSchema = z.object({
    measure: z.literal('tokens'),
    window: z.enum(['day', 'month']),
    max: z.number().int().min(1),
}).strict();

const LlmServiceCapsSchema = z.array(LlmServiceCapSchema).min(1).max(2).superRefine((caps, ctx) => {
    const windows = caps.map((cap) => cap.window);
    if (new Set(windows).size !== windows.length) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'llm.services[].caps: at most one cap per window' });
    }
});

/**
 * One item in `llm.services[]`: a service the tenant names (a provider and a model; its credential is the tenant's).
 * `priority` (lower = higher preference) drives default-service selection.
 * `temperature` / `max_tokens` are per-service values with a declared default: 0.1 and 4096,
 * the values every provider adapter's own config used when they were absent, so an absent key and the written
 * default are the same call.
 */
export const LLMServiceItemSchema = z.object({
    name: ModelServiceNameSchema,
    provider: ModelProviderNameSchema,
    model: z.string().min(1).max(128),
    priority: z.number().int().min(0),
    temperature: z.number().min(0).max(2).default(0.1),
    max_tokens: z.number().int().min(256).max(32768).default(4096),
    confidence_threshold: z.number().min(0).max(1).optional(),
    caps: LlmServiceCapsSchema.optional(),
}).strict();

/**
 * `llm.services[]` plus optional
 * global tunables. `provider` / `model` at this level are REJECTED — the
 * catalog supersedes them. Strictness rejects unknown keys so legacy
 * scalar `provider`/`model` fail with a clear error path.
 */
export const LLMProviderConfigBaseSchema = z.object({
    services: z.array(LLMServiceItemSchema).min(1).max(32),
    // The floor an intent's self-reported score must clear when no service declares its own: the platform's
    // one named default, written here so an absent key is a value a contract can write.
    confidence_threshold: z.number().min(0).max(1).default(DEFAULT_CONFIDENCE_THRESHOLD),
}).strict();

const uniqueServiceNames = (val: z.infer<typeof LLMProviderConfigBaseSchema>, ctx: z.RefinementCtx): void => {
    // Uniqueness on `name`.
    const seen = new Set<string>();
    for (const svc of val.services) {
        if (seen.has(svc.name)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['services'],
                message: `llm.services[]: duplicate service name '${svc.name}'`,
            });
        }
        seen.add(svc.name);
    }
};

export const LLMProviderConfigSchema = LLMProviderConfigBaseSchema.superRefine(uniqueServiceNames);

// ============================================================================
// ASSISTANT CONFIG SCHEMA
// ============================================================================

// Pre-LLM Topic Gate
export const TopicScopeStrategySchema = z.enum([
    'auto_derived',
    'embedding_similarity',
    'llm_classifier',
    // The gate switched off, written: an absent `topic_scope` is `{ strategy: auto_derived }`, never "no gate".
    'off',
]);

// Hard-Refusal tier. The threshold is tenant-authored but clamped to
// a bias-to-refuse range — the ceiling is a fixed code constant so a tenant
// cannot raise it (e.g. to 0.95) and make the hard tier fail open in practice.
export const HARD_REFUSAL_THRESHOLD_CEILING = 0.7;

const HardRefusalCategorySchema = z.object({
    // `SlugSchema` ITSELF, not a third spelling of it. This was
    // `z.string().regex(…).refine(…)` — the character class and the `__` refusal written out
    // inline, and MISSING the `.max(64)` later added to the authority. `ContractSlug`'s own
    // published description names this copy as the one that reached the document permissively;
    // what nobody noticed is that it was permissive against the STORE too. A category
    // name over 64 characters passed this parser and reached
    // `contract."semantics/labels".element_name`, a `VARCHAR(64)` — a `22001` that, unclassified,
    // answers 500. Exactly the defect that `.max(64)` closed at the authority and this copy never
    // received.
    //
    // Found by teaching the corpus walk to enter an array's items: the document refuses the
    // over-long name through `$ref: ContractSlug` and the parser accepted it, and no clause could
    // emit that comparison while `categories[]` was unentered.
    name: SlugSchema,
}).strict();

export const HardRefusalsDeclarationSchema = z.object({
    confidence_threshold: z.number().min(0).max(HARD_REFUSAL_THRESHOLD_CEILING),
    categories: z.array(HardRefusalCategorySchema).min(1)
        .superRefine((cats, ctx) => {
            const seen = new Set<string>();
            for (const c of cats) {
                if (seen.has(c.name)) {
                    ctx.addIssue({
                        code: z.ZodIssueCode.custom,
                        message: `duplicate hard-refusal category: ${c.name}`,
                    });
                }
                seen.add(c.name);
            }
        }),
}).strict();

export const TopicScopeDeclarationSchema = z.object({
    strategy: TopicScopeStrategySchema.optional(),
    description: modelDirected(z.string().trim().min(1).max(2000).optional()),
    confidence_threshold: z.number().min(0).max(1).optional(),
    off_topic_instruction: modelDirected(z.string().trim().min(1).max(1000).optional()),
    hard_refusals: HardRefusalsDeclarationSchema.optional(),
    /**
     * WHICH `embeddings.services[]` entry this gate embeds with. Required
     * when `strategy` is `embedding_similarity`; cross-checked in
     * `contract-schema.ts` against the declared catalog.
     *
     * The reference is explicit rather than "the only service" because the moment
     * a tenant declares a second one, an implicit rule either breaks or silently
     * picks. It is also what gives the secret something to key to: the credential
     * points at a service NAME, so the consumer must name one too.
     */
    embedding_service: ModelServiceNameSchema.optional(),
}).strict();

// Drift detection is orthogonal to topic scope.
// Tracks consecutive assistant turns whose intent_type starts with `conversation.`;
// a system reminder is injected when the window reaches the declared threshold.
/** Consecutive conversation turns that raise the drift reminder when a contract declares no `drift_detection`. */
export const DEFAULT_MAX_TURNS_WITHOUT_DOMAIN_ACTION = 5;

export const DriftDetectionConfigSchema = z.object({
    max_turns_without_domain_action: z.number().int().min(1).max(20).default(DEFAULT_MAX_TURNS_WITHOUT_DOMAIN_ACTION),
}).strict();

/**
 * The BEHAVIOUR half of the conversation treatment (named for the
 * effect it has, not for the actor that has it — hence not `assistant`).
 */
export const TreatmentBehaviorSchema = z.object({
    persona: modelDirected(z.string().max(2000).optional()),
    instructions: z.array(modelDirected(z.string().max(500))).max(20).optional(),
    topic_scope: TopicScopeDeclarationSchema.optional(),
    drift_detection: DriftDetectionConfigSchema.optional(),
});

export const ToneSchema = z.enum(['formal', 'neutral', 'casual', 'technical']);

export const VerbositySchema = z.enum(['low', 'medium', 'high']);

export const FormatTypeSchema = z.enum(['text', 'markdown', 'json', 'structured']);

export const EnvelopeSchema = z.enum(['none', 'conversation_message', 'email', 'raw']);

/**
 * STRICT, like `ContractTreatmentStyle` (`additionalProperties: false`), so
 * `PATCH /contract/treatment {"style":{"tonee":"formal"}}` is refused by name instead of answering
 * 200 for a write that did nothing. The merged value a PATCH stores is judged by this same
 * schema, which a row holding an undeclared nested key would refuse on every PATCH; none can: a
 * publish and the route both refuse it, the merge stores the parsed value, and the database is
 * created fresh, with no row an older, lenient seam wrote.
 */
export const StyleDirectiveSchema = z.enum(['include', 'omit', 'model_decides']);

export const TreatmentStyleSchema = z.object({
    tone: ToneSchema.optional(),
    verbosity: VerbositySchema.optional(),
    // `model_decides` is the base: an absent key inherits (a profile reads the baseline's, the baseline's is `model_decides`).
    greeting: StyleDirectiveSchema.optional(),
    signature: StyleDirectiveSchema.optional(),
    max_length: z.number().int().min(10).max(10000).optional(),
    emojis: StyleDirectiveSchema.optional(),
}).strict();

/** Strict like `TreatmentStyleSchema` above, and for the same reason. */
export const TreatmentFormatSchema = z.object({
    type: FormatTypeSchema.optional(),
    envelope: EnvelopeSchema.optional(),
}).strict();

/**
 * IANA time-zone identifier validity. Node bundles ICU, whose
 * IANA zone database is the SAME one the runtime `ZoneResolver`
 * (via `@js-temporal/polyfill`) consults — so a zone
 * accepted here resolves at runtime, and vice versa. This is an identifier-validity
 * check only; DST-aware instant resolution remains the resolver's sole job.
 */
function isValidIanaTimeZone(zone: string): boolean {
    try {
        return Boolean(new Intl.DateTimeFormat('en-US', { timeZone: zone }));
    } catch {
        return false;
    }
}

/** The `timezone` singleton value — a validated IANA identifier. */
export const TimezoneSchema = z.string().max(60).refine(isValidIanaTimeZone, {
    message: 'must be a valid IANA time zone identifier (e.g. "America/New_York")',
});

export const CoercionRailsSchema = z.object({
    enforce_machine_format: z.boolean().optional(),
    enforce_email_envelope: z.boolean().optional(),
}).strict();

export const SafetyRailsSchema = z.object({
    require_structured_for_machine_audience: z.boolean().optional(),
}).strict();

/**
 * `treatment.rails`: the NON-OVERRIDABLE half of the treatment.
 *
 * One node, not two sibling keys, and that is an alignment requirement rather
 * than a preference: the partition names a `Rails` type, and only a single node
 * gives it a counterpart on every other surface — type `Rails` ↔ key `rails` ↔
 * column `treatment/rails` ↔ path `/contract/treatment/rails`. Two siblings
 * would derive two DDL identifiers and two paths where one node existed, so the
 * retired-to-introduced counts would drift from 14→14 / 18→18 to 14→15 / 18→19
 * and the four surfaces would stop agreeing about how many things there are.
 *
 * It also states the override boundary IN the document: as siblings, `coercion`
 * and `safety` would sit beside `output`, `style` and `format` with nothing
 * marking two of them global and the rest profile-overridable.
 */
export const RailsSchema = z.object({
    coercion: CoercionRailsSchema.optional(),
    safety: SafetyRailsSchema.optional(),
}).strict();

/**
 * The response-payload shape, formerly `constraints`.
 *
 * Renamed by effect: it shapes the RESPONSE PAYLOAD, and `constraints` was a
 * homonym of the root `constraints` section for DATA
 * validation. The same word at two levels with different effects is exactly the
 * disease this rename treats.
 *
 * Stays MERGEABLE (profiles may override it). That is forced, not chosen:
 * profiles carry the presentation fields today, so making it a rail would remove
 * an existing override capability and break the "no runtime semantics change"
 * promise.
 */
export const TreatmentOutputSchema = z.object({
    forbid_text_body: z.boolean().optional(),
}).strict();

// ============================================================================
// THE TREATMENT PARTITION
// ============================================================================
//
//   Treatment = Mergeable ⊕ { profiles, rails }
//     Mergeable = behaviour + presentation   → profiles: Partial<Mergeable>
//     Rails     = { coercion, safety }       → applied AFTER the merge
//
// Previously the baseline and the profile were both built from one shared
// base, so "a profile is a partial override of the baseline" was DERIVABLE.
// Moving the rails inside `treatment` gives the baseline two fields the profile
// must NOT inherit, which breaks that derivation unless the split is explicit.
// Adding two optional fields and trusting the resolver to ignore them is the
// failure mode "reject, never ignore" exists to prevent.
//
// Coherence: JSON format ⊥ greeting: include; forbid_text_body ⊥ text/markdown.

/** The presentation half of the mergeable treatment. */
const treatmentPresentationFields = {
    style: TreatmentStyleSchema.optional(),
    format: TreatmentFormatSchema.optional(),
    output: TreatmentOutputSchema.optional(),
    locale: z.string().max(20).optional(),
};

type TreatmentCoherenceInput = {
    style?: { greeting?: string } | undefined;
    format?: { type?: string | undefined } | undefined;
    output?: { forbid_text_body?: boolean } | undefined;
};

const treatmentCoherence = (t: TreatmentCoherenceInput, ctx: z.RefinementCtx): void => {
    if (t.format?.type === 'json' && t.style?.greeting === 'include') {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'JSON format is incompatible with style.greeting: include',
            path: ['style', 'greeting'],
        });
    }
    if (t.output?.forbid_text_body === true
        && (t.format?.type === 'text' || t.format?.type === 'markdown')) {
        ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: 'forbid_text_body=true is incompatible with text/markdown format type',
            path: ['output', 'forbid_text_body'],
        });
    }
};

/**
 * MERGEABLE — every field a profile may override, field-for-field. The single
 * definition both the baseline and the profile are built from, so the two shapes
 * cannot drift apart and leave `mergeTreatment` silently dropping a field.
 *
 * STRICT, and that is load-bearing rather than tidiness. A non-strict `z.object`
 * STRIPS unknown keys instead of rejecting them: measured before this change,
 * `ProfileSchema.safeParse({ name: 'terse', coercion: {…} })` SUCCEEDED and
 * silently discarded `coercion`. So removing the rails from this field set is
 * necessary but not sufficient to make a rail unreachable from a profile — the
 * shape must also be closed, or "reject, never ignore" degrades into
 * exactly the silent-acceptance defect `runtime.auth` had.
 */
export const MergeableTreatmentSchema = TreatmentBehaviorSchema
    .extend(treatmentPresentationFields)
    .strict();

/**
 * The baseline treatment as a WIRE shape — `MergeableTreatmentSchema` plus the
 * coherence refinement. Kept separate because `.superRefine()` yields a
 * ZodEffects, which cannot be `.extend()`ed: the raw `MergeableTreatmentSchema`
 * is what `TreatmentSchema` and `ProfileSchema` are composed FROM, and this is
 * what a caller PUTs at `/contract/treatment`. Both must reject an incoherent
 * treatment; only one of them can be extensible.
 */
export const BaselineTreatmentSchema = MergeableTreatmentSchema
    .superRefine((t, ctx) => treatmentCoherence(t, ctx));

/**
 * A named partial override of the baseline — one `treatment.profiles[]` entry.
 *
 * `channels` is the profile's own membership list, and it is
 * extended in HERE rather than into `MergeableTreatmentSchema` on purpose: it is
 * not a treatment field that merges over the baseline, it is the statement of WHERE
 * this profile applies. It replaces `channels[].profile` — a pointer that used to
 * sit on a row the product may own, which its producer could not survive.
 *
 * The reference (this channel must be declared) is checked at the write seams that
 * see the whole document, as every other cross-root reference is; the parse sees
 * the shape and the one invariant a single document CAN settle, below.
 */
export const ProfileSchema = MergeableTreatmentSchema
    .extend({ name: SlugSchema, channels: z.array(ChannelNameSchema).optional() })
    .superRefine((t, ctx) => treatmentCoherence(t, ctx));

/**
 * ONE profile per channel — the same invariant
 * `contract."treatment/profiles/channels"` enforces with its PRIMARY KEY, checked
 * here so the AUTHOR meets it with a YAML path instead of a 23505 from the import.
 *
 * It has to be an error rather than a merge: `mergeTreatment` takes ONE profile, so
 * two claims would invent profile composition, and `resolveEffectiveTreatment`
 * picks with `.find()`, so two would silently resolve by DECLARATION ORDER.
 */
const uniqueChannelClaims = (
    profiles: ReadonlyArray<{ name: string; channels?: ReadonlyArray<string> }>,
    ctx: z.RefinementCtx,
): void => {
    const claimedBy = new Map<string, string>();
    profiles.forEach((p, i) => {
        (p.channels ?? []).forEach((channel, j) => {
            const owner = claimedBy.get(channel);
            if (owner !== undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: ['profiles', i, 'channels', j],
                    message: `treatment.profiles[${i}].channels[${j}]: channel '${channel}' is `
                        + `already claimed by profile '${owner}'. A channel resolves to at most one `
                        + 'profile.',
                });
                return;
            }
            claimedBy.set(channel, p.name);
        });
    });
};

const uniqueProfileNames = (profiles: ReadonlyArray<{ name: string }>, ctx: z.RefinementCtx): void => {
    const seen = new Set<string>();
    for (const p of profiles) {
        if (seen.has(p.name)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['profiles'],
                message: `treatment.profiles[]: duplicate profile name '${p.name}'`,
            });
        }
        seen.add(p.name);
    }
};

/**
 * THE `treatment` ROOT — the baseline's mergeable fields inline, plus the two
 * members that are the treatment's own and are NOT part of the override set.
 * There is deliberately no intermediate `assistant:` key: `assistant` names
 * the ACTOR, not the effect.
 */
export const TreatmentSchema = MergeableTreatmentSchema
    .extend({
        profiles: z.array(ProfileSchema)
            .max(50)
            .superRefine(uniqueProfileNames)
            .superRefine(uniqueChannelClaims)
            .optional(),
        rails: RailsSchema.optional(),
        // The BASELINE's gate is on unless `strategy: off` is written; a profile's `topic_scope` stays a partial override.
        topic_scope: TopicScopeDeclarationSchema.default({ strategy: 'auto_derived' }),
    })
    .superRefine((t, ctx) => treatmentCoherence(t, ctx));

// ============================================================================
// EMBEDDINGS CONFIG
// ============================================================================

/**
 * One item in `embeddings.services[]`.
 *
 * Structurally symmetric with `LLMServiceItemSchema` — the two were already ruled to
 * be siblings ("both declare an external model provider; neither contains
 * the other"). Strictly smaller: no `priority`, because provider failover would
 * fall out of the llm/services machinery if it were ever wanted, and that is a
 * consequence to note rather than a reason to build the field now.
 *
 * The identity is NOT speculative generality. It is REQUIRED by the credential:
 * a secret must key to a declaration that exists, and the singleton this replaces
 * gave it nothing to point at (see `EmbeddingsConfigSchema` below).
 */
export const EmbeddingServiceItemSchema = z.object({
    name: ModelServiceNameSchema,
    provider: ModelProviderNameSchema,
    model: z.string().trim().min(1).max(128),
}).strict();

/**
 * `embeddings.services[]`, replacing the `.strict()` singleton
 * `{provider, model}` that lived on the tenant row.
 *
 * The singleton could not carry a credential. Its secret keyed to NOTHING: the
 * lookup read `embeddings.provider` out of the blob and matched a row in a
 * separate table, with no constraint connecting them — so changing the declared
 * provider silently orphaned the stored credential. That is unfixable while the
 * declaration has no row to reference.
 *
 * `provider` / `model` at this level are REJECTED by strictness, so a contract
 * still carrying the old scalar shape fails with a clear path rather than being
 * silently ignored.
 */
export const EmbeddingsConfigBaseSchema = z.object({
    services: z.array(EmbeddingServiceItemSchema).min(1).max(32),
}).strict();

const uniqueEmbeddingServiceNames = (
    val: z.infer<typeof EmbeddingsConfigBaseSchema>,
    ctx: z.RefinementCtx,
): void => {
    const seen = new Set<string>();
    for (const svc of val.services) {
        if (seen.has(svc.name)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['services'],
                message: `embeddings.services[]: duplicate service name '${svc.name}'`,
            });
        }
        seen.add(svc.name);
    }
};

export const EmbeddingsConfigSchema = EmbeddingsConfigBaseSchema
    .superRefine(uniqueEmbeddingServiceNames);

// ============================================================================
// PAYMENTS CONFIG
// ============================================================================

/**
 * What a payments service uses its provider for: a single charge, or a recurring one the
 * provider runs. The same two words as the payment port's `PAYMENT_MODES`
 * (`@zarel-ai/payment-port`), which this publishable package does not depend on; contract-api,
 * which composes both, holds the two equal (`payment-modes-are-the-ports`).
 */
/** The bounds and the default of a payment service's `checkout_lifetime_minutes`, mirrored by its column's CHECK and DEFAULT. */
export const PAYMENT_CHECKOUT_LIFETIME_MINUTES = { min: 30, max: 1440, default: 60 } as const;

export const PAYMENT_SERVICE_MODES = ['one_time', 'recurring'] as const;
export type PaymentServiceMode = typeof PAYMENT_SERVICE_MODES[number];

/**
 * A payment provider's id, as its descriptor spells it (`PaymentProviderIdSchema` in the port).
 * Which ids exist is the composition's installed set, judged where a publish persists the
 * section, never here: the contract names no provider (`docs/policies/payments.md` §1).
 */
export const PaymentProviderNameSchema = z.string()
    .regex(/^[a-z][a-z0-9-]*$/, 'must match ^[a-z][a-z0-9-]*$').min(1).max(32);

/**
 * One item in `payments.services[]`: the tenant's own account with a provider, by name. Its
 * credential is never here — it is put through `PUT /runtime/credentials/payment_service/{name}`.
 * Its name is the one a transition's payment block names (`PaymentServiceNameSchema`).
 */
export const PaymentServiceItemSchema = z.object({
    name: PaymentServiceNameSchema,
    provider: PaymentProviderNameSchema,
    modes: z.array(z.enum(PAYMENT_SERVICE_MODES)).min(1).max(PAYMENT_SERVICE_MODES.length)
        .refine((modes) => new Set(modes).size === modes.length, { message: 'a mode is listed twice' }),
    /**
     * The one currency this service charges in, an ISO 4217 code. A publish judges it against the list of
     * its provider's descriptor and against every `currency` field a payment block of the service reads; a merchant
     * that charges in two currencies declares two services. Required: no service charges in "whatever the record says".
     */
    currency: CurrencyCodeSchema,
    /**
     * How long a checkout page this service opens stays payable, in minutes. It reaches the provider as the
     * checkout's `expires_at`. The bounds are the narrowest window the providers the port models accept (30 minutes)
     * and a day; the default is an hour.
     */
    checkout_lifetime_minutes: z.number().int().min(PAYMENT_CHECKOUT_LIFETIME_MINUTES.min).max(PAYMENT_CHECKOUT_LIFETIME_MINUTES.max)
        .default(PAYMENT_CHECKOUT_LIFETIME_MINUTES.default),
}).strict();

export const PaymentsConfigSchema = z.object({
    services: z.array(PaymentServiceItemSchema).min(1).max(32),
}).strict().superRefine((val, ctx) => {
    const seen = new Set<string>();
    val.services.forEach((svc, i) => {
        if (seen.has(svc.name)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: ['services', i, 'name'],
                message: `payments.services[]: duplicate service name '${svc.name}'`,
            });
        }
        seen.add(svc.name);
    });
});

// ============================================================================
// RUNTIME CONFIG (unified)
// ============================================================================

// ============================================================================
// CONVERSATION LIMITS — per-ROLE conversation-turn caps
// ============================================================================

/**
 * One per-role conversation-turn cap. The role is a VALUE (`role:`), consistent with
 * `authorization` grants and `llm.services[]` — never a map key. (This
 * comment was once FALSE, while `authorization` was a
 * map keyed by role and on-path; the structural-key normalization restored
 * the convention, and the `contract-schema-structural-keys` fitness test now
 * enforces it mechanically rather than leaving it to a comment.)
 * Absent field = unlimited for that window. This is ACCESS/COST control on a
 * principal class, distinct from `llm.assistant.*` (assistant behavior):
 * it gates whether/how much a principal may invoke conversation, BEFORE the LLM runs.
 *
 * `public` is the anonymous principal's role, so capping `public`
 * bounds anonymous conversation. A principal's effective cap is the MAX over its roles
 * (most-permissive, consistent with role-union scope resolution): a role absent
 * here is unlimited and wins, so only principals whose every role is capped
 * (e.g. the anonymous session — `public` only) get fenced.
 *
 * Two cap AXES:
 *   - `caps` entries with `scope: user` — PER-ACTOR (each individual principal). For
 *     `public` the per-day cap is keyed on the visitor's salted IP-hash, so each
 *     anonymous visitor gets its own daily budget.
 *   - `caps` entries with `scope: total` — AGGREGATE: total turns/day across ALL actors
 *     fenced to this role. Charged only when EVERY role the actor holds declares
 *     a total (same MAX-of-roles exemption), so named users with any uncapped
 *     role are never throttled. There is no per-session aggregate (a session is
 *     inherently one actor).
 */
/**
 * The most a tenant may declare for each composite-write leaf. A composite write holds one
 * transaction on a database every tenant of the shard shares, so its size and its duration have a
 * limit that is the platform's and not a tier's: a plan does not clamp these leaves (`contracts` §6),
 * so publish refuses a declaration above them instead. The numbers are the maintainer's judgement
 * (ruled on in the quota review). `max_duration_ms` is also enforced inside a statement: the write's transaction
 * runs with `statement_timeout` set to what is left of it (`fenceStatements`, `@zarel-ai/data-access`).
 */
export const COMPOSITE_WRITE_CEILING = Object.freeze({
    max_depth: 10,
    max_records: 1000,
    max_duration_ms: 30_000,
} as const);

/**
 * The bounds a composite write is fenced by.
 *
 * They live at the root that names what they configure — per-role access and cost control —
 * inside a block that restores their meaning. `max_records: 200` alone reads as "200 records total"; the
 * containing block is what says it bounds ONE composite write, which is the same reasoning that
 * names every other quota key `max_<subject>_per_<window>`.
 *
 * `max_duration_ms` is read only inside the composite write path — between its plan's steps and as
 * the statement fence of its APPLY — so it bounds ONE composite write and not "a transaction" — the
 * name is a correction rather than a preference.
 *
 * Each leaf declares the RANGE it may take — up to {@link COMPOSITE_WRITE_CEILING} — and NOT the
 * number it takes when absent. That number is `COMPOSITE_WRITE_WHEN_UNDECLARED`, spelled once beside
 * the resolver that applies it.
 *
 * The leaves carried `.default()` until a review measured what that cost: zod materialises a
 * default on parse, so `composite_write: { max_records: 2 }` parsed to all FIVE members, four of
 * them at the platform's number. A second role declaring any leaf therefore declared
 * `max_records: 200` too, and the per-leaf MAX in `resolveCompositeWrite` — the whole reason a
 * partial block is allowed — could never see the tightening. Optional-and-silent is what makes a
 * partial declaration stay partial, through the parse, into the stored JSONB, and out the other
 * side.
 */
export const CompositeWriteSchema = z.object({
    max_depth: z.number().int().min(1).max(COMPOSITE_WRITE_CEILING.max_depth).optional(),
    max_records: z.number().int().min(1).max(COMPOSITE_WRITE_CEILING.max_records).optional(),
    max_duration_ms: z.number().int().min(100).max(COMPOSITE_WRITE_CEILING.max_duration_ms).optional(),
}).strict();

/**
 * THE catalog of the caps a conversation can be bounded by: the ten (measure, scope, window)
 * combinations the platform meters, each with the name its bound goes by on a plan's ceiling and on
 * a refusal's evidence. A combination outside it is not metered (a total has no session aggregate,
 * and turns have no monthly window: what a month bounds is spend; a message has no user scope, its cap is the tenant's), so a `caps` entry naming one is
 * refused at parse, and a cap that parses is a cap something reads.
 */
export const CAP_SLOTS = [
    { measure: 'turns', scope: 'user', window: 'session', bound: 'max_user_turns_per_session' },
    { measure: 'turns', scope: 'user', window: 'day', bound: 'max_user_turns_per_day' },
    { measure: 'turns', scope: 'total', window: 'day', bound: 'max_total_turns_per_day' },
    { measure: 'tokens', scope: 'user', window: 'session', bound: 'max_user_tokens_per_session' },
    { measure: 'tokens', scope: 'user', window: 'day', bound: 'max_user_tokens_per_day' },
    { measure: 'tokens', scope: 'total', window: 'day', bound: 'max_total_tokens_per_day' },
    { measure: 'tokens', scope: 'user', window: 'month', bound: 'max_user_tokens_per_month' },
    { measure: 'tokens', scope: 'total', window: 'month', bound: 'max_total_tokens_per_month' },
    // What a reaction's `message` effect may send as the entry's role on its channel (the entry's `channel`
    // narrows it). Not a conversation's volume: no turn is counted, a message directive is.
    { measure: 'messages', scope: 'total', window: 'day', bound: 'max_total_messages_per_day' },
    { measure: 'messages', scope: 'total', window: 'month', bound: 'max_total_messages_per_month' },
] as const satisfies ReadonlyArray<{ measure: CapMeasure; scope: CapScope; window: CapWindow; bound: string }>;

/** The bound a conversation cap goes by on a plan's ceiling: one name per catalog slot. */
export const CONVERSATION_CAP_KEYS = CAP_SLOTS.map((slot) => slot.bound);

/** The bound of a (measure, scope, window), or `undefined` for a combination the platform does not meter. */
export function capBoundOf(measure: CapMeasure, scope: CapScope, window: CapWindow): typeof CAP_SLOTS[number]['bound'] | undefined {
    return CAP_SLOTS.find((slot) => slot.measure === measure && slot.scope === scope && slot.window === window)?.bound;
}

export const ConversationCapSchema = z.object({
    measure: z.enum(['turns', 'tokens', 'messages']),
    scope: z.enum(['user', 'total']),
    window: z.enum(['session', 'day', 'month']),
    max: z.number().int().min(1),
}).strict().superRefine((cap, ctx) => {
    if (capBoundOf(cap.measure, cap.scope, cap.window) !== undefined) return;
    ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `caps: no ${cap.scope === 'total' ? 'aggregate' : 'per-user'} ${cap.measure} cap is metered `
            + `per ${cap.window}. The caps are: ${CAP_SLOTS.map((s) => `${s.measure}/${s.scope}/${s.window}`).join(', ')}.`,
    });
});

const uniqueCaps = (caps: ReadonlyArray<z.infer<typeof ConversationCapSchema>>, ctx: z.RefinementCtx): void => {
    const seen = new Set<string>();
    caps.forEach((cap, index) => {
        const key = `${cap.measure}/${cap.scope}/${cap.window}`;
        if (seen.has(key)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: [index], message: `caps[${index}]: duplicate cap ${key}` });
        }
        seen.add(key);
    });
};

/** A quota entry's `caps`: one rule for a publish and for every other writer of the column. */
export const ConversationCapsSchema = z.array(ConversationCapSchema).max(CAP_SLOTS.length).superRefine(uniqueCaps);

export const QuotaEntrySchema = z.object({
    role: PolicyRoleSchema,
    // Narrows the cap to one channel. Takes `ChannelNameSchema`,
    // the schema `channels[].name` is DEFINED with, so the reference and its target
    // cannot disagree about what a channel may be called; the same derivation the
    // profile-channel gate pins for `treatment.profiles[].channels[]`.
    channel: ChannelNameSchema.optional(),
    // `hard`: the caps below are CEILINGS for every actor holding the role, whatever else it holds, and
    // a metering fault on them refuses. `soft` (the default) is the MAX-of-roles reading, and is written
    // the same way `hard` is.
    enforcement: z.enum(['soft', 'hard']).default('soft'),
    // The role's turn and token caps, one entry per (measure, scope, window). Per-user entries bound each
    // principal (MAX across the roles it holds); total entries bound the role's aggregate. The monthly
    // token window is a calendar month in UTC, the bound a tenant is billed against. `[]` (the default) is
    // the written spelling of "this role declares no cap": unlimited for a named principal.
    caps: ConversationCapsSchema.default([]),
    // How many actions may execute between two human turns. It is a budget on
    // cost and latency, not a safety control: safety is `effect: confirm`, which is exact and
    // per-action, and a step count cannot replace it (a plan of five `list` steps fires no
    // confirm and is still a loop). `1` means the assistant does not chain — the value the
    // three-state `planning_mode` enum used to spell `disabled`.
    max_chained_actions_per_turn: z.number().int().min(1).optional(),
    composite_write: CompositeWriteSchema.optional(),
}).strict().refine(
    // An empty block declares NOTHING and is not free: `anyEntryDeclaresCompositeWrite` reads a
    // PRESENT block as a declaration, so the write path pays an uncached role lookup to resolve
    // every leaf to the platform default it would have returned without asking. Refused for the
    // same reason a channel-narrowed block is — a declaration that decides nothing is worse than
    // no declaration, because an operator believes they set something.
    //
    // On the ENTRY, not on `CompositeWriteSchema`: the block's own schema stays a plain
    // `z.object`, so `parse({})` still yields `{}` and the "no leaf carries a default" property
    // stays directly assertable.
    (entry) => entry.composite_write === undefined || Object.keys(entry.composite_write).length > 0,
    { message: '`composite_write` declares no bound. Name at least one leaf, or omit the block.', path: ['composite_write'] },
).refine(
    // `hard` qualifies the turn and token caps and nothing else, so a hard entry that declares
    // none of them binds nothing — the knob-that-decides-nothing §9b refuses.
    (entry) => entry.enforcement === 'soft' || entry.caps.length > 0,
    {
        message: '`enforcement: hard` makes this entry\'s turn and token caps ceilings, and it declares none. '
            + 'Declare a cap, or leave `enforcement` at `soft`.',
        path: ['enforcement'],
    },
);

/**
 * One cap per (role, channel) — the same key `uq_quotas_class` enforces in the
 * database, checked here so the author meets it with a message instead of a 23505.
 *
 * The unqualified entry is part of the key, not outside it: two `role: public` rows
 * with no `channel` are a duplicate, exactly as `UNIQUE NULLS NOT DISTINCT` says.
 * A qualified and an unqualified row for one role are NOT — that pair is the whole
 * point (the role's cap, and its refinement on one channel).
 */
const uniqueQuotaClasses = (val: ReadonlyArray<z.infer<typeof QuotaEntrySchema>>, ctx: z.RefinementCtx): void => {
    const seen = new Set<string>();
    val.forEach((entry, index) => {
        const key = `${entry.role}\u0000${entry.channel ?? ''}`;
        if (seen.has(key)) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: [index],
                message: entry.channel === undefined
                    ? `quotas[${index}]: duplicate cap for role '${entry.role}'`
                    : `quotas[${index}]: duplicate cap for role '${entry.role}' on channel `
                        + `'${entry.channel}'`,
            });
        }
        seen.add(key);
    });
};

/**
 * A composite-write bound may not be narrowed to a channel — REFUSED at publish rather than
 * accepted and ignored.
 *
 * A composite write is not a conversation turn: it arrives through the record surface, which has
 * no channel, so `resolveCompositeWrite` has nothing to match a narrowed row against and reads
 * only the role's own row. Accepting the declaration anyway is the exact defect this whole arc
 * exists to close — a number a tenant sets, a 2xx, and a platform default applied forever. The
 * turn and token caps above are narrowable because a turn names its channel.
 */
const compositeWriteIsNotNarrowedToAChannel = (
    val: ReadonlyArray<z.infer<typeof QuotaEntrySchema>>,
    ctx: z.RefinementCtx,
): void => {
    val.forEach((entry, index) => {
        if (entry.channel !== undefined && entry.composite_write !== undefined) {
            ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: [index, 'composite_write'],
                message: `quotas[${index}]: \`composite_write\` cannot be narrowed to a channel `
                    + `(role '${entry.role}', channel '${entry.channel}'). A composite write does not `
                    + 'arrive on a channel, so this bound would be stored and never read. Declare it '
                    + `on the unqualified '${entry.role}' entry.`,
            });
        }
    });
};

export const QuotasConfigSchema = z.array(QuotaEntrySchema).max(20)
    .superRefine(uniqueQuotaClasses)
    .superRefine(compositeWriteIsNotNarrowedToAChannel);

// ============================================================================
// THE DISSOLVED `runtime:` BLOCK
// ============================================================================
//
// There is deliberately no `RuntimeConfigSchema` any more. The block admitted
// nine members that were at least six unrelated concerns — an engine, a
// conversation treatment, surfaces, tool sources, per-role access control and a
// data-model singleton — so it got no name, it got DISSOLVED. Each member is now
// a root of `SystemContractSchema` named for what it configures:
//
//   llm · embeddings · treatment · channels · mcp_servers · quotas · timezone
//
// `runtime.auth` is GONE outright, not relocated. It was declared
// `z.undefined()` — reserved-and-rejected — so it carried no authored data and
// had nothing to move. Its removal also closes a publication defect:
// the generator emitted `"auth": {}`, which in JSON Schema accepts ANYTHING,
// so the published schema stated the exact opposite of the parser.
//
// The individual root schemas are defined above; `contract-schema.ts` mounts
// them, and its root is `.strict()`, so a root the contract no longer has is
// refused rather than silently dropped. Not with a `z.undefined()` marker here,
// which would reproduce the very `{}` publication defect this dissolution removes.

// ============================================================================
// METADATA SCHEMA
// ============================================================================

// Per-tenant Desk-shell branding. UI-only tenant
// IDENTITY data (NOT presentational structure) — a logo URL + one accent color.
// The display NAME is not here: it reuses the localized tenant label
// (`tenant_i18n`). Validated at parse so an unsafe URL / non-hex color is
// rejected before publish; re-validated again in the SPA.
//   - logo_url: `https://…` or a site-relative path (`/…`). Rejects `http:`,
//     `javascript:`, `data:`, and protocol-relative `//host`.
//   - accent_color: a 6-digit hex (`#RRGGBB`).
//   - terms_url / privacy_url: where the tenant's terms of service and privacy policy
//     are, linked from its registration page. An absolute `https://` URL only: the sign-in pages
//     live on another host than the tenant's, so a site-relative path would point at nothing.
const LOGO_URL_RE = /^(https:\/\/|\/(?!\/))/;
const ACCENT_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const AGREEMENT_URL_RE = /^https:\/\/[^/\s]+(\/\S*)?$/;
export const BrandingSchema = z.object({
    logo_url: z.string().regex(LOGO_URL_RE, 'logo_url must be an https:// URL or a site-relative path').optional(),
    accent_color: z.string().regex(ACCENT_COLOR_RE, 'accent_color must be a 6-digit hex color (#RRGGBB)').optional(),
    terms_url: z.string().regex(AGREEMENT_URL_RE, 'terms_url must be an absolute https:// URL').optional(),
    privacy_url: z.string().regex(AGREEMENT_URL_RE, 'privacy_url must be an absolute https:// URL').optional(),
}).strict();

// Tenant `metadata.label` moved to sibling
// `*.i18n.<locale>.yaml` (top-level `metadata: { label, description }`
// block). The structural metadata block keeps only the identifier, `domain`
// and `branding`. It declares no `version`: a contract's version is the one its
// publication makes, and the key was accepted and dropped (FR-019).
export const MetadataSchema = z.object({
    name: z.string().min(1).optional(),
    domain: z.string().max(50).optional(),
    branding: BrandingSchema.optional(),
}).strict();
