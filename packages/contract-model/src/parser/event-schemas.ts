// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * Unified Event-Condition-Action (ECA) Zod Schemas (supersedes the
 * older `events.hooks` shape).
 *
 * One `events` contract section, `events.rules`: an array of ECA rules
 * (→ contract.events + contract."events/effects"). How a webhook is retried is the
 * platform's, not the contract's.
 *
 * A rule = a trigger (`on` + its binding columns) + which occurrences it takes +
 * `do:` an ordered list of typed effects. A rule on a record takes those whose
 * boolean field `when` names is true, so its logic is the entity's; a
 * `system.event` rule, whose payload is no record, takes those its `condition`
 * (L0 rules-DSL expression, evaluated fail-closed at the sink) holds for. An effect is a `webhook` (outbound
 * notification) or a `flow` (start an in-tenant flow via the
 * durable `flow.start` job, as the occurrence actor or an opt-in `assumable`
 * `as_role` definer-rights role).
 *
 * Field-level checks live here (`.strict()`, pseudo-role rejection). The
 * cross-field belts — `flow.as_role ∈ declared assumable roles` (author feedback; the
 * guard is `flow.start`, over the role as stored),
 * `flow.start ∈ declared flows`, unique rule name — need sibling sections and
 * live in the contract-schema superRefine; `condition` parseability is an L2
 * write-seam belt.
 */

import { z } from 'zod';
import { ownValue, signedFixedSpanMs } from '@zarel-ai/core';
import { PRODUCED_SYSTEM_EVENT_NAMES, unproducedSystemEventMessage } from '../domain/types/system-event-producers.js';
import { APPROVAL_WRITE_VERBS } from '../domain/types/approval-request.js';
import { SCHEDULE_FIRED_EVENT, SCHEDULE_FIRED_PAYLOAD_KEYS } from '../domain/types/schedule-fired.js';
import { TOPIC_GATE_HARD_REFUSED_EVENT, TOPIC_GATE_HARD_REFUSED_PAYLOAD_KEYS } from '../domain/types/topic-gate-hard-refused.js';
import { eventTemplateField, FLOW_EFFECT_PUBLIC_AS_ROLE } from '../domain/types/flow-effect-templates.js';
import { uniqueNames } from '../schemas/unique-names.js';
import { ChannelNameSchema, KebabSlugSchema } from '../schemas/intent-foundation.js';
import { dottedEventIdentifiers } from './event-condition-reads.js';
import { isPseudoRole } from './reserved-roles.js';

// ============================================================================
// EVENT NAME SCHEMA — dotted-slug identifier
//
// Event identifiers follow an `<entity>.<verb>` (or
// deeper) convention — e.g. `environment.requested`. The generic SlugSchema does not
// permit dots; EventNameSchema is a strict superset allowing dot-separated
// snake_case segments.
// ============================================================================

export const EventNameSchema = z.string().regex(
    /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/,
    'Must be lowercase, start with a letter, and contain only lowercase letters, digits, underscores, and dots (snake_case dotted name, e.g. `environment.requested`)',
);

/**
 * The widths the COLUMNS have, so a name too long for one is a validation error at BOTH doors
 * rather than a driver fault at whichever door is used.
 *
 * `contract.events` is `name VARCHAR(128)`, `entity`/`field` `VARCHAR(32)`, and
 * `event`/`flow`/`from`/`to` `VARCHAR(64)` — measured, not assumed. Unbounded, a 200-character
 * rule name passed every schema, reached the INSERT and raised `22001`, which the data-access
 * fault map does not classify at all: a 500 where a 400 belongs, on the publish path and on the
 * HTTP path alike.
 *
 * THIS CANNOT BREAK ANYTHING THAT WORKS — because every bound below MIRRORS A COLUMN, so every
 * value it newly rejects is a value the column already rejects and no contract that publishes
 * today stops publishing. That argument is only as good as the mirroring: `fields` has no width
 * (`TEXT[]`) and is deliberately left alone below, because `reassemble` re-parses stored rules
 * with this union on the READ path, and a bound with no column behind it would turn a row that
 * was legally stored into a 500 on every list. Bounding here rather than at the HTTP seam is what
 * keeps ONE judge for both doors — the property this file exists to hold.
 */
const RULE_NAME_MAX = 128;
const ENTITY_REF_MAX = 32;
const SCOPE_REF_MAX = 64;

const RuleNameSchema = EventNameSchema.max(RULE_NAME_MAX);
const EntityRefSchema = z.string().min(1).max(ENTITY_REF_MAX);
const ScopeRefSchema = z.string().min(1).max(SCOPE_REF_MAX);

// ============================================================================
// EFFECTS — the `do:` list. Discriminated union on `type`.
// ============================================================================

export const EventPayloadSchema = z.object({
    include: z.array(z.string().min(1)).min(1),
}).strict();

/** A `webhook` effect — outbound notification. */
export const WebhookEffectSchema = z.object({
    type: z.literal('webhook'),
    emit: z.string().min(1),
    payload: EventPayloadSchema,
}).strict();

// `as_role` (when set) MUST be a declared, non-pseudo tenant role. The
// `assumable` + plan-ceiling belt is in the contract-schema superRefine.
export const FlowEffectAsRoleSchema = z.string().min(1).refine(
    (role) => !isPseudoRole(role),
    { message: 'as_role must be a declared tenant role, not a pseudo-role (owner/public)' },
);

/** Templated map ({{record.*}}) passed to the started flow. */
export const FlowEffectPayloadSchema = z.record(z.string().min(1), z.string().min(1));

/** A `flow` effect — start an in-tenant flow via the durable `flow.start` job. */
export const FlowEffectSchema = z.object({
    type: z.literal('flow'),
    start: z.string().min(1),
    // Absent and `public` are one meaning: the run holds only what every principal holds. `public` is the written
    // spelling; it is no role to assume, so only a record-event rule may name it (a schedule, due or refusal source needs a real role).
    as_role: z.union([z.literal(FLOW_EFFECT_PUBLIC_AS_ROLE), FlowEffectAsRoleSchema]).optional(),
    payload: FlowEffectPayloadSchema,
}).strict();

/**
 * Whom a `message` effect reaches: a PARTY, never an address (`docs/policies/channels.md` §5). `owner` is the
 * record's owner; `role:<name>` is the members the role is bound to; `<reference>.<field>` is a `personal` field of the record
 * a reference of the record names, whose sealed value is read only in transit at the directive's fetch. The one pattern is what `a-contract-names-no-destination`
 * admits the key `to` under, as it admits a transition's `to` as a state slug: it can hold no address, URL or host.
 */
export const MESSAGE_PARTY_PATTERN = '^(owner|role:[a-z][a-z0-9_]*|[a-z][a-z0-9_]*\\.[a-z][a-z0-9_]*)$';
const MESSAGE_PARTY_RE = new RegExp(MESSAGE_PARTY_PATTERN);

/**
 * One of a template's variables and the field of the record it takes. A list and not a map keyed by the variable's
 * name: that name is one the tenant declares on its template, which `contract-schema-structural-keys` refuses in key
 * position (`docs/measured/code/2235-…`).
 */
export const MessageVariableSchema = z.object({
    name: z.string().regex(/^[a-z][a-z0-9_]*$/),
    from: z.string().min(1),
}).strict();

/**
 * A `message` effect — one message sent on a channel because the record was written. It names the role it
 * sends as (an assumable one, as a flow effect's), the party it reaches, the channel, and the template the channel
 * declares with the record field each of the template's variables takes. The transport, the address and the
 * provider's rules are the channel's and its adapter's, never the contract's.
 *
 * `channel` is judged by `ChannelNameSchema` and read as the plain string it is on the wire, as `as_role` and
 * `start` are: the brand belongs to a channel's own declaration, not to a name another section cites.
 */
export const MessageEffectSchema = z.object({
    type: z.literal('message'),
    as_role: FlowEffectAsRoleSchema,
    to: z.string().regex(MESSAGE_PARTY_RE, 'to must be `owner`, `role:<role name>` or `<reference field>.<personal field>`: a party or a field, never an address'),
    channel: ChannelNameSchema.transform((name): string => name),
    template: KebabSlugSchema,
    variables: uniqueNames(z.array(MessageVariableSchema).min(1), 'message variable', 'within a message').optional(),
}).strict();

export const EventEffectSchema = z.discriminatedUnion('type', [
    WebhookEffectSchema,
    FlowEffectSchema,
    MessageEffectSchema,
]);

// ============================================================================
// RULES — discriminated union on `on`. Each rule carries `do[]`, and `when?` on a record or `condition?` on a system event.
//
// `state.transitioned` is FLATTENED (one rule per transition: `from`/`to` on the
// rule itself) — the older `transitions[]` array is removed.
// ============================================================================

// Every rule has a name and effects.
const RuleCoreShape = {
    name: RuleNameSchema,
    do: z.array(EventEffectSchema).min(1),
};
/** A rule on a record: `when` names the boolean field of the record that decides it, which the validator resolves. */
const RecordRuleShape = {
    ...RuleCoreShape,
    when: EntityRefSchema.regex(/^[a-z][a-z0-9_]*$/, '`when` is the name of one boolean field of the record, never an expression, which is declared as a computed field').optional(),
};
/** What a rule on a record answers to a `condition`; any other key it does not have is refused as unknown. */
const recordRuleRefusal = {
    error: (issue: { readonly code?: string | undefined; readonly keys?: unknown }): string | undefined =>
        (issue.code === 'unrecognized_keys' && Array.isArray(issue.keys) && issue.keys.includes('condition')
            ? 'a rule on a record takes no `condition`: declare the expression as a boolean field of the entity (`compute`, `strategy: read`) and name it, `when: <field>`'
            : undefined),
};

// Actor-relative trigger qualifier (record.* only). `owner` fires
// only when the acting principal IS the record's own owner (the structural
// signature of a self-action, e.g. self-registration); `any` (default when
// absent) imposes no constraint. Evaluated STRUCTURALLY at the matcher (not the
// condition DSL, which stays a pure record-field expression). No broader actor
// vocabulary (e.g. a role name) until a second use-case demands it (YAGNI).
const ActorIsSchema = z.enum(['owner', 'any', 'other']).optional();

export const RecordCreatedRuleSchema = z.strictObject({
    on: z.literal('record.created'),
    entity: EntityRefSchema,
    actor_is: ActorIsSchema,
    ...RecordRuleShape,
}, recordRuleRefusal);

export const RecordUpdatedRuleSchema = z.strictObject({
    on: z.literal('record.updated'),
    entity: EntityRefSchema,
    // `fields` IS NOT BOUNDED, and the exception is the point. `contract.events.fields` is
    // `TEXT[]` — no width at all — so a bound here would have no column behind it, and
    // `reassemble` re-parses every stored rule with this union ON THE READ PATH: a rule
    // published before the bound with a longer field name would make `GET /contract/events/rules`
    // answer 500 for the WHOLE list. The claim above holds for the seven bounds that mirror a
    // column and would have been false for this one.
    fields: z.array(z.string().min(1)).optional(),
    actor_is: ActorIsSchema,
    ...RecordRuleShape,
}, recordRuleRefusal);

export const RecordDeletedRuleSchema = z.strictObject({
    on: z.literal('record.deleted'),
    entity: EntityRefSchema,
    actor_is: ActorIsSchema,
    ...RecordRuleShape,
}, recordRuleRefusal);

/**
 * A signed fixed-length ISO-8601 span (`-PT24H`, `PT1H`, `+P1D`): where a `record.due` rule fires
 * relative to the record's field. A month or a year has no fixed length, and nothing is not an offset.
 */
export const DueOffsetSchema = z.string()
    // The stored column is `VARCHAR(16)` (`chk_events_due_offset`): the width is the parser's, so a span too long is a 400 that names it.
    .max(16, 'offset must be at most 16 characters')
    .refine((o) => signedFixedSpanMs(o) !== null,
        'offset must be a signed fixed-length ISO-8601 duration — weeks, days, hours, minutes or seconds (-PT24H, PT1H, +P1D) that lasts longer than nothing');

/**
 * What a `record.due` rule may not say: both ways of being due, neither or half of one; and, with no schedule, anything that
 * reads the slot (`{{event.<k>}}` in a flow's payload), which would read nothing forever.
 */
function dueRuleIssues(
    due: { readonly field?: string | undefined; readonly offset?: string | undefined; readonly schedule?: string | undefined; readonly do: ReadonlyArray<z.infer<typeof EventEffectSchema>> },
): Array<{ readonly path: Array<string | number>; readonly message: string }> {
    const issues: Array<{ readonly path: Array<string | number>; readonly message: string }> = [];
    if (due.schedule !== undefined) {
        for (const key of ['field', 'offset'] as const) {
            if (due[key] !== undefined) issues.push({ path: [key], message: `a record.due rule is due by its \`schedule\` or by \`field\` and \`offset\`, not both: remove \`${key}\` or \`schedule\`` });
        }
    } else {
        for (const key of ['field', 'offset'] as const) {
            if (due[key] === undefined) issues.push({ path: [key], message: 'a record.due rule names when each record is due: `field` and `offset` (a moment of the record), or `schedule` (every slot of a declared schedule)' });
        }
    }
    due.do.forEach((effect, index) => {
        if (effect.type !== 'flow') return;
        for (const [key, raw] of Object.entries(effect.payload)) {
            const named = eventTemplateField(raw);
            if (named === undefined || (due.schedule !== undefined && (SCHEDULE_FIRED_PAYLOAD_KEYS as readonly string[]).includes(named))) continue;
            issues.push({
                path: ['do', index, 'payload', key],
                message: due.schedule === undefined ? `'${raw}' reads the slot of a schedule, and this rule follows none`
                    : `'${raw}' is not something a slot carries: it has ${SCHEDULE_FIRED_PAYLOAD_KEYS.join(', ')}`,
            });
        }
    });
    return issues;
}

/**
 * Fires for a record when its turn comes, by exactly one of: `field` + `offset`, a moment of its own (`field` is a stored `datetime`
 * or `date` of `entity`), or `schedule`, every slot of a declared schedule (both names are checked by the validator).
 */
export const RecordDueRuleSchema = z.strictObject({
    on: z.literal('record.due'),
    entity: EntityRefSchema,
    field: EntityRefSchema.optional(),
    offset: DueOffsetSchema.optional(),
    schedule: ScopeRefSchema.optional(),
    ...RecordRuleShape,
}, recordRuleRefusal).superRefine((rule, ctx) => {
    for (const issue of dueRuleIssues(rule)) ctx.addIssue({ code: 'custom', ...issue });
    // A due moment has no actor, as a schedule's slot has none: a flow it starts runs as a declared role.
    rule.do.forEach((effect, index) => {
        if (effect.type === 'flow' && (effect.as_role === undefined || effect.as_role === FLOW_EFFECT_PUBLIC_AS_ROLE)) {
            ctx.addIssue({
                code: 'custom', path: ['do', index, 'as_role'],
                message: `Event rule '${rule.name}': a flow started by a due record must declare 'as_role'. A due moment has no actor, so without it the flow would run as nobody`,
            });
        }
    });
});

export const StateTransitionedRuleSchema = z.strictObject({
    on: z.literal('state.transitioned'),
    entity: EntityRefSchema,
    field: EntityRefSchema,
    from: ScopeRefSchema,
    to: ScopeRefSchema,
    ...RecordRuleShape,
}, recordRuleRefusal);

// An approval became PENDING: an approval request was raised on `entity`, on any door. NO
// `condition` key: the REST door raises without reading the record, so a condition would see data
// one door has and the other not. The key is left OUT of the shape rather than declared and
// refused, so `.strict()` refuses it as unknown and the published schema cannot list it.
//
// THE SELECTOR IS EXACTLY ONE OF TWO: `field` (+ optional `from`/`to`) reaches
// transition requests on that state field; `verb` reaches write requests holding that verb. Both
// keys are declared optional on the one shape, and the refinement below holds the "exactly one",
// because a union of two strict objects publishes a `oneOf` whose refusals name neither key.
const ApprovalRuleSelectorShape = {
    entity: EntityRefSchema,
    field: EntityRefSchema.optional(),
    from: ScopeRefSchema.optional(),
    to: ScopeRefSchema.optional(),
    verb: z.enum(APPROVAL_WRITE_VERBS).optional(),
    ...RuleCoreShape,
};

/** The keys of an approval rule its selector refinement reads, as the shape above parses them. */
type ApprovalRuleSelector = Pick<z.output<z.ZodObject<typeof ApprovalRuleSelectorShape>>, 'field' | 'from' | 'to' | 'verb'>;

// The parameter is `selector`, not `rule`: the expression-site census reads schema files as text,
// and a `rule:` here reads as an undeclared expression site
// (docs/measured/code/1699-a-parameter-named-condition-is-an-expression-site.md).
const refineApprovalRuleSelector = (on: 'approval.requested' | 'approval.expired') => (selector: ApprovalRuleSelector, ctx: z.RefinementCtx): void => {
    if ((selector.field === undefined) === (selector.verb === undefined)) {
        ctx.addIssue({
            code: 'custom',
            path: [selector.field === undefined ? 'field' : 'verb'],
            message: `an ${on} rule selects with exactly one of \`field\` (transition requests) or `
                + '`verb` (write requests)',
        });
    }
    if (selector.verb !== undefined && (selector.from !== undefined || selector.to !== undefined)) {
        ctx.addIssue({
            code: 'custom',
            path: [selector.from !== undefined ? 'from' : 'to'],
            message: '`from`/`to` narrow a transition, and a `verb` rule selects writes, which have no transition',
        });
    }
};

export const ApprovalRequestedRuleSchema = z.object({ on: z.literal('approval.requested'), ...ApprovalRuleSelectorShape })
    .strict().superRefine(refineApprovalRuleSelector('approval.requested'));

// An approval EXPIRED: a pending request on `entity` passed its deadline undecided. The same
// selector and the same absent `condition`, for the same reason: the clock closes a request
// without reading the record.
export const ApprovalExpiredRuleSchema = z.object({ on: z.literal('approval.expired'), ...ApprovalRuleSelectorShape })
    .strict().superRefine(refineApprovalRuleSelector('approval.expired'));

// The inbound primitive: a platform-plane fact enters the tenant
// and triggers its declared rules. `event` is the plane-vocabulary occurrence
// name published by the platform (e.g. `lifecycle.provision_completed`);
// `condition` reads BARE fields over the event payload (the same L0
// evaluator context as record rules — one grammar, two sources); templates in
// the effects bind `{{event.<field>}}` and `{{actor}}`. Unlike record rules
// there is no `entity` — a system event is not a record occurrence.
/**
 * The produced events whose occurrence carries a CLOSED payload and no actor a run could authorize
 * as: what a webhook may include and a flow's payload may name, what a condition reads bare, and why
 * a flow they start must name the role it runs as. One table, read by {@link closedPayloadRuleIssues}.
 */
const CLOSED_PAYLOAD_EVENTS: Readonly<Record<string, {
    readonly keys: readonly string[];
    readonly conditionExample: string;
    readonly asRoleRequired: string;
}>> = {
    [SCHEDULE_FIRED_EVENT]: {
        keys: SCHEDULE_FIRED_PAYLOAD_KEYS,
        conditionExample: '"missed > 0"',
        asRoleRequired: 'a flow started by a schedule must declare \'as_role\'. A slot has no actor, so without it '
            + 'the run would authorize as the platform\'s automation actor, which holds no role of the tenant.',
    },
    // Never the user's text: the payload is the category, the input's hash and identifiers.
    [TOPIC_GATE_HARD_REFUSED_EVENT]: {
        keys: TOPIC_GATE_HARD_REFUSED_PAYLOAD_KEYS,
        conditionExample: '"category == \'<name>\'"',
        asRoleRequired: 'a flow started by a hard refusal must declare \'as_role\'. The refused turn\'s actor may be '
            + 'an anonymous visitor holding no role of the tenant, so the run is authorized as the role the rule names.',
    },
};

/**
 * What a `system.event` rule on a closed-payload event may not say: a condition through the
 * `event.` prefix (which fails closed at runtime), a flow effect without `as_role` or with a
 * `{{event.<k>}}` outside the payload, a webhook `include` outside the payload. Part of the rule's schema, so the whole publish and the granular
 * `/contract/events/rules` door refuse it alike.
 */
function closedPayloadRuleIssues(
    declared: { readonly name: string; readonly event: string; readonly do: ReadonlyArray<z.infer<typeof EventEffectSchema>> },
    // The rule's `condition`, passed beside it: neither parameter declares an expression key
    // (`expression-site-coverage` counts every `condition:` and `rule:` spelled in this file).
    conditionText: string | undefined,
): Array<{ readonly path: Array<string | number>; readonly message: string }> {
    const closed = ownValue(CLOSED_PAYLOAD_EVENTS, declared.event);
    if (closed === undefined) return [];
    const issues: Array<{ readonly path: Array<string | number>; readonly message: string }> = [];
    const dotted = conditionText === undefined ? [] : dottedEventIdentifiers(conditionText);
    if (dotted.length > 0) {
        issues.push({
            path: ['condition'],
            message: `Event rule '${declared.name}': condition uses '${dotted[0]}', which fails closed at runtime. `
                + `Conditions read BARE payload fields — e.g. ${closed.conditionExample}.`,
        });
    }
    declared.do.forEach((effect, index) => {
        if (effect.type === 'flow') {
            if (effect.as_role === undefined || effect.as_role === FLOW_EFFECT_PUBLIC_AS_ROLE) {
                issues.push({ path: ['do', index, 'as_role'], message: `Event rule '${declared.name}': ${closed.asRoleRequired}` });
            }
            for (const [key, raw] of Object.entries(effect.payload)) {
                const named = eventTemplateField(raw);
                if (named !== undefined && !closed.keys.includes(named)) {
                    issues.push({
                        path: ['do', index, 'payload', key],
                        message: `Event rule '${declared.name}': a ${declared.event} flow payload may name only `
                            + `${closed.keys.join(', ')}; '${raw}' is not one of them.`,
                    });
                }
            }
        }
        if (effect.type === 'webhook') {
            const foreign = effect.payload.include.filter((key) => !closed.keys.includes(key));
            if (foreign.length > 0) {
                issues.push({
                    path: ['do', index, 'payload', 'include'],
                    message: `Event rule '${declared.name}': a ${declared.event} webhook may include only `
                        + `${closed.keys.join(', ')}; '${foreign[0]}' is not one of them.`,
                });
            }
        }
    });
    return issues;
}

export const SystemEventRuleSchema = z.object({
    on: z.literal('system.event'),
    // Only an event something produces: a rule on any other publishes and never fires, and
    // nothing at run time tells it from one whose event has not happened yet. Here, so the whole
    // publish and the granular `/contract/events/rules` door refuse it alike.
    event: z.enum(PRODUCED_SYSTEM_EVENT_NAMES, { error: (issue) => unproducedSystemEventMessage(issue.input) }),
    // Typed, optional scope selector for `flow.*` events — names the
    // declared flow whose completion the rule reacts to (existence checked in the
    // validator). The matcher scopes by it directly, no condition-parse for the
    // common case; a `flow == '<name>'` condition remains a valid alternative.
    flow: ScopeRefSchema.optional(),
    // Typed, optional scope selector for `schedule.fired` — names the declared schedule whose
    // slots the rule reacts to (existence checked in the validator). REQUIRED on that event and
    // refused on every other one; the one way to scope by schedule (no `schedule ==` condition).
    schedule: ScopeRefSchema.optional(),
    ...RuleCoreShape,
    // The one expression an event rule holds: a system event's payload is no record, so it has no field to name.
    condition: z.string().min(1).optional(),
}).strict().superRefine((rule, ctx) => {
    for (const issue of closedPayloadRuleIssues(rule, rule.condition)) ctx.addIssue({ code: 'custom', ...issue });
});

export const EventRuleSchema = z.discriminatedUnion('on', [
    RecordCreatedRuleSchema,
    RecordUpdatedRuleSchema,
    RecordDeletedRuleSchema,
    RecordDueRuleSchema,
    StateTransitionedRuleSchema,
    ApprovalRequestedRuleSchema,
    ApprovalExpiredRuleSchema,
    SystemEventRuleSchema,
]);

// ============================================================================
// EVENTS SECTION (top-level in YAML)
// ============================================================================

export const EventsSectionSchema = z.object({
    rules: z.array(EventRuleSchema).optional(),
}).strict();
