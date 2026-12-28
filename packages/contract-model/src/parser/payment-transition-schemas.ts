// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
// ============================================================================
// PAYMENT BLOCKS ON A TRANSITION (docs/policies/payments.md §6)
// ============================================================================
//
// Paying is a state transition: entering a state opens one of the `OPERATIONS` below (a checkout, a refund, a
// subscription, or the change or the cancellation of one), declared by its block on the transition, and each result
// the provider reports leads, through `outcomes`, to a state only the `payments` role moves.
//
// A LEAF module like `transition-schemas.ts`, which consumes it: zod and `./common.js` only. What
// these schemas hold is the SHAPE of one transition's block. What needs the rest of the document — that a
// path reaches a `currency` field, that a service is declared and runs the mode, that an outcome's
// state is reached by a `payments`-only transition — is `payment-transition-validators.ts`, over the contract.

import { z } from 'zod';

import { SlugSchema } from './common.js';

/** A field of a record, or a chain of reference fields ending at one: `delivery_fee`, `product.price`. */
export const RecordPathSchema = z.string()
    .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){0,3}$/, 'a field of the record, or reference fields joined by `.` ending at one')
    .max(160);

/** The record's lines: one per element of a `reference[]` field, or one per row of an entity whose `reference` points at it, read off the element. */
export const PaymentLinesSchema = z.object({
    /** The record's `reference[]` field whose elements are the lines, or `<entity>@<reference>`: the rows of that entity whose `reference` field points at the record. */
    from: z.string().regex(/^[a-z][a-z0-9_]*(@[a-z][a-z0-9_]*)?$/, 'a `reference[]` field of the record, or `<entity>@<reference>`').max(160),
    /** Each line's description, read off the element. */
    description: RecordPathSchema,
    /** Each line's quantity, a `number` read off the element. */
    quantity: RecordPathSchema,
    /** Each line's unit amount, a `currency` read off the element. */
    unit_amount: RecordPathSchema,
}).strict();

/**
 * Who pays: the record's `owner`, or a role the contract declares. Never an address: the runtime
 * keeps none, and the provider's page asks the payer for what it needs.
 */
export const PayerSchema = SlugSchema;

/**
 * One field an outcome sets on the way: read `from` a field of the record the charge was not read from (`default_plan`) or of
 * the payment or the subscription the provider reported (`payment.occurred_at`), or set to a
 * constant `value`. A list of entries naming their `field`, never a map keyed by it: a field the
 * tenant declares is a value, not a key (`contract-schema-structural-keys`).
 */
export const OutcomeSetSchema = z.union([
    z.object({
        field: SlugSchema,
        from: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/, 'a field of the record, or `payment.<field>` / `subscription.<field>`'),
    }).strict(),
    z.object({
        field: SlugSchema,
        value: z.union([z.string().max(1024), z.number(), z.boolean(), z.null()]),
    }).strict(),
]);

/**
 * Where one result leads: always a block naming the state (a key has one type, never "a state or a block"), and
 * the fields to set on the way. A bare state is refused naming `{ to: <state> }`; staying where the transition was opened
 * from is written as that state.
 */
const OutcomeBlockSchema = z.object({
    to: SlugSchema,
    set: z.array(OutcomeSetSchema).min(1).max(32).optional(),
}).strict().superRefine((o, ctx) => {
    const seen = new Set<string>();
    (o.set ?? []).forEach((entry, i) => {
        if (seen.has(entry.field)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['set', i, 'field'], message: `the field '${entry.field}' is set twice` });
        }
        seen.add(entry.field);
    });
});

export const PaymentOutcomeSchema = z.preprocess((outcome, ctx) => {
    if (typeof outcome === 'string') {
        ctx.addIssue({ code: 'custom', message: `an outcome is a block: write \`{ to: ${outcome} }\``, path: [] });
        return z.NEVER;
    }
    return outcome;
}, OutcomeBlockSchema);

export type PaymentOutcome = z.output<typeof PaymentOutcomeSchema>;

/**
 * The results a provider reports for each operation, design §4.3. A refund's are the ledger's own words for
 * what it did to the charge (the maintainer's ruling of 2026-11-14): `refunded` when it completes the
 * charge, `partially_refunded` when a balance is left, `failed`; a `full` refund reports no
 * `partially_refunded`, since it can only complete.
 */
export const isFullRefund = (amount: unknown): boolean => typeof amount === 'object' && amount !== null && 'kind' in amount && amount.kind === 'full';

export const PAYMENT_OUTCOMES = {
    checkout: ['succeeded', 'failed', 'expired'],
    refund: ['partially_refunded', 'refunded', 'failed'],
    refund_full: ['refunded', 'failed'],
    subscribe: ['activated', 'failed', 'expired'],
    /** What the provider reports of a subscription for as long as it lives, whatever state its record is in by then. */
    subscribe_later: ['renewed', 'past_due', 'canceled'],
    change: ['changed', 'failed'],
    cancel: ['canceled', 'failed'],
} as const;

/**
 * A payments service's name: what `payments.services[].name` declares and an operation's `with.service` names,
 * one schema for both. The `contract."payments/services".name` CHECK, which the model services share.
 */
export const PaymentServiceNameSchema = z.string().regex(/^[a-z][a-z0-9_-]*$/, 'must match ^[a-z][a-z0-9_-]*$').min(1).max(64);

/** `with` of `payments.checkout`: what is charged (the record's lines, or one amount) and who pays. */
export const CheckoutWithSchema = z.object({
    service: PaymentServiceNameSchema,
    /** The record's lines; or `amount`, a single line. */
    lines: PaymentLinesSchema.optional(),
    /** A single line's amount, a `currency` read off the record. */
    amount: RecordPathSchema.optional(),
    payer: PayerSchema,
}).strict().superRefine((c, ctx) => {
    if ((c.lines === undefined) === (c.amount === undefined)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['lines'], message: 'a checkout declares exactly one of `lines` and `amount`' });
    }
});

/**
 * How much a refund returns, always a block: all of it (`{ kind: full }`), a `currency` read off the record, or the lines a
 * record returns. The bare `full` is refused naming `{ kind: full }`.
 */
export const RefundAmountSchema = z.preprocess((amount, ctx) => {
    if (typeof amount === 'string') {
        ctx.addIssue({ code: 'custom', message: amount === 'full' ? 'a refund\'s amount is a block: write `amount: { kind: full }`' : `a refund's amount is a block: write \`amount: { kind: from, from: ${amount} }\``, path: [] });
        return z.NEVER;
    }
    return amount;
}, z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('full') }).strict(),
    z.object({ kind: z.literal('from'), from: RecordPathSchema }).strict(),
    z.object({ kind: z.literal('lines'), lines: PaymentLinesSchema }).strict(),
]));

/** `with` of `payments.refund`. */
export const RefundWithSchema = z.object({
    service: PaymentServiceNameSchema,
    amount: RefundAmountSchema,
}).strict();

/** When a change or a cancellation takes effect: at once, or when the period already paid ends. */
export const SUBSCRIPTION_EFFECTIVE = ['immediately', 'period_end'] as const;
const SubscriptionEffectiveSchema = z.enum(SUBSCRIPTION_EFFECTIVE);

/** What a subscription is for: the record's `reference` field naming it (`requested_plan`), read when the transition is entered. */
const SubscriptionItemSchema = RecordPathSchema;

/** `with` of `payments.subscribe`: what the provider charges each period, how often, for which item, and who pays. */
export const SubscribeWithSchema = z.object({
    service: PaymentServiceNameSchema,
    item: SubscriptionItemSchema,
    /** What each period charges, a `currency` read off the record. */
    amount: RecordPathSchema,
    /** How often it is charged: one unit of the calendar, as a payment provider counts a period. */
    interval: z.string().regex(/^P[1-9]\d*[DWMY]$/, 'an ISO 8601 period of one unit: `P1M`, `P1Y`, `P2W`').max(8),
    payer: PayerSchema,
}).strict();

/** How many of the item a change asks for: as many as the subscription holds, or a `number` read off the record. */
export const SubscriptionQuantitySchema = z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('current') }).strict(),
    z.object({ kind: z.literal('from'), from: RecordPathSchema }).strict(),
]);

/** `with` of `payments.change`: what the record's live subscription moves to, and when. */
export const ChangeWithSchema = z.object({
    service: PaymentServiceNameSchema,
    item: SubscriptionItemSchema,
    /** The price of one of the item per period, a `currency` read off the record. */
    amount: RecordPathSchema,
    quantity: SubscriptionQuantitySchema.default({ kind: 'current' }),
    effective: SubscriptionEffectiveSchema,
}).strict();

/** `with` of `payments.cancel`: when the record's live subscription ends. */
export const CancelWithSchema = z.object({
    service: PaymentServiceNameSchema,
    effective: SubscriptionEffectiveSchema,
}).strict();

/**
 * One operation an installed capability offers a transition to open: the arguments a transition supplies (`with`), the
 * vocabulary of results the capability reports (`answers` and `later`, of which `required` must each say where they lead), and
 * the kind of directive the runtime opens. The ONE declaration of an operation: the `opens` schema, the publish
 * rules, the derived transitions and the runtime's reads all take it from here, so a further operation is one entry.
 */
export interface OperationDeclaration {
    /** `<capability>.<operation>`, the name a transition opens. */
    readonly name: string;
    /** The kind of payment it opens (`payment_kind`). */
    readonly kind: PaymentBlockKey;
    /** The mode its service must run (`payments.services[].modes`); absent for one that follows whatever charge it acts on. */
    readonly mode?: 'one_time' | 'recurring';
    readonly with: z.ZodType<Readonly<Record<string, unknown>>>;
    /** The results that answer the transition itself, for a given `with`: one of them comes for each time it is entered. */
    readonly answers: (args: Readonly<Record<string, unknown>>) => readonly string[];
    /**
     * The results reported after it was answered, for as long as what it opened lives (a renewal). The record has left the
     * waiting state by then, so each leads from every state the record may be in while that lives (`derive-operation-edges.ts`).
     */
    readonly later: readonly string[];
    /** The results after which nothing it opened or acted on lives on to report another word of. */
    readonly ends: readonly string[];
    /** The results that say nothing happened at the provider: they lead only from the waiting state, which another word may have left. */
    readonly unchanged: readonly string[];
    /**
     * The results that move something at the provider and may come with no charge: one that leaves its subscription unpaid writes
     * what it sets and leaves the record delinquent, since only a payment takes it out.
     */
    readonly mayPayNothing: readonly string[];
    /**
     * Whether it acts on something already paid for (a charge, a live subscription), which a `failed` one leaves as it was: its
     * `failed` then returns the record to where the transition was opened from, and its waiting state is its own.
     */
    readonly actsOnPaid: boolean;
    /** The results a transition must say where they lead: where the ledger leaves the subject changes with each. */
    readonly required: (args: Readonly<Record<string, unknown>>) => readonly string[];
    /**
     * The authenticated inbound that reports an outcome: the provider-events door, whose event types
     * the ledger's declaration of the kind names (`settledBy`).
     */
    readonly inbound: string;
    /** Whether the transition opening it needs a person to confirm it (a charge is the payer's own act, a refund is not). */
    readonly needsConfirmation: boolean;
}

export type PaymentBlockKey = 'checkout' | 'refund' | 'subscribe' | 'change' | 'cancel';

/** Every result an operation can report for a given `with`: what a transition may name in its `outcomes`. */
export const operationResults = (declaration: OperationDeclaration, args: Readonly<Record<string, unknown>>): readonly string[] =>
    [...declaration.answers(args), ...declaration.later];

/** The key a transition opens an operation under: owned by a contract publish, so no granular transition route writes it. */
export const OPENS_KEYS = ['opens'] as const;

const CHECKOUT = {
    name: 'payments.checkout',
    kind: 'checkout',
    mode: 'one_time',
    with: CheckoutWithSchema,
    answers: () => PAYMENT_OUTCOMES.checkout,
    later: [],
    ends: [],
    unchanged: ['failed', 'expired'],
    mayPayNothing: [],
    actsOnPaid: false,
    required: () => [],
    inbound: 'payment_provider_events',
    needsConfirmation: false,
} as const satisfies OperationDeclaration;

const refundAnswers = (args: Readonly<Record<string, unknown>>): readonly string[] => (isFullRefund(args['amount']) ? PAYMENT_OUTCOMES.refund_full : PAYMENT_OUTCOMES.refund);

const REFUND = {
    name: 'payments.refund',
    kind: 'refund',
    with: RefundWithSchema,
    answers: refundAnswers,
    later: [],
    ends: [],
    unchanged: ['failed'],
    mayPayNothing: ['partially_refunded', 'refunded'],
    actsOnPaid: true,
    required: refundAnswers,
    inbound: 'payment_provider_events',
    needsConfirmation: true,
} as const satisfies OperationDeclaration;

/** A subscription: the payer authorizes it once on the provider's page, and the provider charges it each period until it ends. */
const SUBSCRIBE = {
    name: 'payments.subscribe',
    kind: 'subscribe',
    mode: 'recurring',
    with: SubscribeWithSchema,
    answers: () => PAYMENT_OUTCOMES.subscribe,
    later: PAYMENT_OUTCOMES.subscribe_later,
    ends: ['failed', 'expired', 'canceled'],
    unchanged: ['failed', 'expired'],
    mayPayNothing: [],
    actsOnPaid: false,
    required: () => PAYMENT_OUTCOMES.subscribe,
    inbound: 'payment_provider_events',
    needsConfirmation: false,
} as const satisfies OperationDeclaration;

/** A change of the record's live subscription: another item, sum or quantity, in force when the provider says so. */
const CHANGE = {
    name: 'payments.change',
    kind: 'change',
    mode: 'recurring',
    with: ChangeWithSchema,
    answers: () => PAYMENT_OUTCOMES.change,
    later: [],
    ends: [],
    unchanged: ['failed'],
    mayPayNothing: ['changed'],
    actsOnPaid: true,
    required: () => PAYMENT_OUTCOMES.change,
    inbound: 'payment_provider_events',
    needsConfirmation: true,
} as const satisfies OperationDeclaration;

/** The end of the record's live subscription, asked from here. */
const CANCEL = {
    name: 'payments.cancel',
    kind: 'cancel',
    mode: 'recurring',
    with: CancelWithSchema,
    answers: () => PAYMENT_OUTCOMES.cancel,
    later: [],
    ends: ['canceled'],
    unchanged: ['failed'],
    mayPayNothing: [],
    actsOnPaid: true,
    required: () => PAYMENT_OUTCOMES.cancel,
    inbound: 'payment_provider_events',
    needsConfirmation: true,
} as const satisfies OperationDeclaration;

/** The registry: every operation a transition may open. A further one is an entry here and an arm of `OpensSchema`. */
export const OPERATIONS: readonly OperationDeclaration[] = Object.freeze([CHECKOUT, REFUND, SUBSCRIBE, CHANGE, CANCEL]);

export const OPERATION_NAMES: readonly string[] = OPERATIONS.map((o) => o.name);

export function operationDeclaration(name: string): OperationDeclaration | undefined {
    return OPERATIONS.find((o) => o.name === name);
}

/** The closed keys of an operation's `outcomes` map: every result it can report with ANY arguments. */
const resultsOf = (o: OperationDeclaration): [string, ...string[]] => [...new Set([...operationResults(o, {}), ...operationResults(o, { amount: { kind: 'full' } })])] as [string, ...string[]];

/** The shape of one arm of `opens`, spelled out so a generic arm carries its type. */
type OpensArm<Name extends string, With extends z.ZodType> = z.ZodObject<{
    operation: z.ZodLiteral<Name>;
    with: With;
    outcomes: z.ZodRecord<z.ZodEnum<{ [result: string]: string }>, typeof PaymentOutcomeSchema>;
}, z.core.$strict>;

/** One arm of a transition's `opens`: an operation, the arguments its declaration takes and the results it can report. */
const arm = <Name extends string, With extends z.ZodType>(declaration: OperationDeclaration & { readonly name: Name; readonly with: With }): OpensArm<Name, With> => z.object({
    operation: z.literal(declaration.name),
    with: declaration.with,
    outcomes: z.partialRecord(z.enum(resultsOf(declaration)), PaymentOutcomeSchema),
}).strict();

/**
 * A transition's `opens`: the operation it opens, the arguments it supplies and where each result leads. One arm per
 * operation of the registry, discriminated by its name, so the arguments and the results an operation can report are
 * checked by that operation's own declaration and a refusal names the key that is wrong. The results a given
 * arguments report (a `full` refund has no `partially_refunded`) are judged by {@link operationIssues}.
 */
export const OpensSchema = z.discriminatedUnion('operation', [arm(CHECKOUT), arm(REFUND), arm(SUBSCRIBE), arm(CHANGE), arm(CANCEL)]);

/** A transition's `opens`, as a contract holds it. */
export interface Opens {
    readonly operation: string;
    readonly with: Readonly<Record<string, unknown>>;
    readonly outcomes: Readonly<Partial<Record<string, PaymentOutcome>>>;
}

/**
 * What a transition's `opens` gets wrong on its own, the ONE statement of these rules: an unknown operation, arguments the
 * operation's declaration refuses, and a result it does not report or a required one the transition says nothing of. The confirmation an operation needs is a check on the transition, judged over the
 * whole entity in `payment-transition-validators.ts`.
 */
export function operationIssues(
    transition: { readonly opens?: Opens | undefined },
): Array<{ readonly path: Array<string | number>; readonly message: string }> {
    const issues: Array<{ readonly path: Array<string | number>; readonly message: string }> = [];
    const { opens } = transition;
    if (opens === undefined) return issues;
    const declaration = operationDeclaration(opens.operation);
    if (declaration === undefined) {
        issues.push({ path: ['opens', 'operation'], message: `'${opens.operation}' is no operation of an installed capability; the operations are ${OPERATION_NAMES.join(', ')}` });
        return issues;
    }
    const parsed = declaration.with.safeParse(opens.with);
    if (!parsed.success) {
        for (const issue of parsed.error.issues) issues.push({ path: ['opens', 'with', ...issue.path.filter((s): s is string | number => typeof s !== 'symbol')], message: `${declaration.name}: ${issue.message}` });
        return issues;
    }
    const known = operationResults(declaration, opens.with);
    const named = Object.entries(opens.outcomes).filter(([, outcome]) => outcome !== undefined).map(([result]) => result);
    if (named.length === 0) issues.push({ path: ['opens', 'outcomes'], message: '`opens` says where at least one result leads' });
    for (const result of named) {
        if (!known.includes(result)) {
            issues.push({ path: ['opens', 'outcomes', result], message: `'${result}' is no result of \`${declaration.name}\` with these arguments, which reports ${known.join(', ')}` });
        }
    }
    // A transition naming none is refused once, above, not once per result it leaves out.
    for (const result of named.length === 0 ? [] : declaration.required(opens.with)) {
        if (!named.includes(result)) {
            issues.push({ path: ['opens', 'outcomes', result], message: `\`opens\` says where each result of \`${declaration.name}\` leads, and it says nothing of '${result}'` });
        }
    }
    return issues;
}

/**
 * The kinds of payment the runtime asks a provider for: one per operation, and `replace`, how a `change` is carried out
 * where the provider cannot change a subscription in place. A directive records one of them; which one is
 * {@link paymentKindOf}'s to say.
 */
export const PAYMENT_KINDS = ['checkout', 'refund', 'subscribe', 'change', 'replace', 'cancel'] as const;
export type PaymentKind = typeof PAYMENT_KINDS[number];

/** What a provider offers for changing a live subscription, as its descriptor declares it; absent for one that runs none. */
export interface SubscriptionChangeOffer {
    /** It changes the item or the quantity in place and prorates by its own policy. */
    readonly proration: boolean;
    /** It accepts a new subscription whose first charge is at a later date. */
    readonly deferred_start: boolean;
}

/**
 * How a provider carries out what a transition opens: the operation's own kind, except a `change`. A provider that
 * prorates changes the live subscription in place (`change`); one that only starts a subscription later opens another for
 * when the paid period ends, in its place (`replace`), so it carries out only a change that waits for that end. `undefined`
 * for a change it carries out in neither way. THE one resolver: a publish refuses by it and the runtime opens by it.
 */
export function paymentKindOf(opened: { readonly key: PaymentBlockKey; readonly block: Pick<PaymentBlock, 'effective'> }, offer: SubscriptionChangeOffer | undefined): PaymentKind | undefined {
    if (opened.key !== 'change') return opened.key;
    if (offer?.proration === true) return 'change';
    return offer?.deferred_start === true && opened.block.effective === 'period_end' ? 'replace' : undefined;
}

/**
 * The operation a transition opens, as the runtime reads it: the declaration's kind, the operation, and the block — the
 * arguments with the outcomes beside them. The one reader of `opens`; never read the column by hand.
 */
export function opensOf(transition: { readonly opens?: Opens | undefined }): { readonly operation: string; readonly key: PaymentBlockKey; readonly block: PaymentBlock } | undefined {
    const { opens } = transition;
    if (opens === undefined) return undefined;
    const declaration = operationDeclaration(opens.operation);
    if (declaration === undefined) return undefined;
    return { operation: opens.operation, key: declaration.kind, block: { ...opens.with, outcomes: opens.outcomes } as PaymentBlock };
}

/**
 * A transition's `opens` as the runtime reads it: the arguments of any operation with the outcomes beside them. The
 * members one operation lacks are absent, so a reader names the `key` before it reads one.
 */
export type PaymentBlock =
    Partial<Omit<z.output<typeof CheckoutWithSchema>, 'service' | 'amount'>>
    & Partial<Omit<z.output<typeof SubscribeWithSchema>, 'service' | 'amount'>>
    & Partial<Omit<z.output<typeof ChangeWithSchema>, 'service' | 'amount'>>
    & { readonly service: string; readonly amount?: string | z.output<typeof RefundAmountSchema> | undefined; readonly outcomes: Opens['outcomes'] };
export type OutcomeSet = z.output<typeof OutcomeSetSchema>;

/** The state an outcome leads to. */
export function outcomeState(outcome: PaymentOutcome): string {
    return outcome.to;
}
