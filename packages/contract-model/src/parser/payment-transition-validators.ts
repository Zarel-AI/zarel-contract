// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The payment blocks on transitions, judged over the whole contract (design §4.4,
 * `docs/policies/payments.md` §6).
 *
 * A pass over the contract a tenant would HOLD, like `entityReferenceViolations`: contract-service
 * runs it over the stored contract after every publish and every granular edit
 * (`effectiveContractRefusals`), so a fragment that omits `payments:` is judged against the services
 * already stored, and contract-validate runs it over a whole document offline. The transition schema holds
 * a block's shape and what one transition can see; this re-judges the per-transition rules too, because a granular
 * write of a transition's guard never sees the stored block (a person confirms a refund, a change or a
 * cancel; each result is one the block reports). What reads the rest of the contract is here: every amount reaches a `currency` field of a record and never a value the model
 * writes; the service is declared and is used for the mode; the payer is the owner or a declared
 * role; every outcome's state is reached only through transitions the `payments` role alone takes, with no
 * person to wait for (a `failed` returning to the state its transition left is judged by the transition carrying the return alone); and a `set` reads only a stored field of the record, the payment or the
 * subscription, or a constant; and a single charge is refundable from the state its transition enters (refusal 11). Whether the provider is installed, runs the mode or can change a subscription is the
 * composition's to answer, at the publish's persistence seam.
 */
import { extractDependencies, parseExpression, type FieldDependency } from '@zarel-ai/expression-core';
import type { AuthorizationConfig } from '../domain/types/authorization.js';
import { rolesTakingTransition } from '../domain/types/authorization.js';
import { currenciesOfField } from '../field-types/types/currency.js';
import { asksAHuman } from './approval-schemas.js';
import { transitionRefOf } from './transition-ref-schema.js';
import { OPERATION_OUTCOME_ROLE } from './derive-operation-edges.js';
import { NO_CONTRIBUTED_NAMES, type ContributedNameSet } from './contributed-names.js';
import {
    opensOf,
    operationDeclaration,
    operationIssues,
    outcomeState,
    type OperationDeclaration,
    type Opens,
    type OutcomeSet,
    type PaymentBlockKey,
    type PaymentOutcome,
} from './payment-transition-schemas.js';

/** The role that alone moves a record to where a payment's result leads. */
export const PAYMENTS_ROLE = OPERATION_OUTCOME_ROLE;

/** What a `set` may read off the payment the provider reported, and off the subscription it is a word on, design §5. */
export const PAYMENT_SET_SOURCES = {
    payment: ['amount', 'fee', 'net', 'occurred_at'],
    subscription: ['item', 'quantity', 'amount', 'current_period_end'],
} as const;

/** A check, as far as asking a person on a transition goes. */
interface AskingCheck {
    readonly on: ReadonlyArray<unknown>;
    readonly approved_by?: 'nobody' | 'actor' | 'others' | undefined;
}

/** Whether a check of the entity asks a person to take the transition `from → to` of `field`. */
function askedOnEdge(checks: ReadonlyArray<AskingCheck> | undefined, field: string, transition: { readonly from: string; readonly to: string }): boolean {
    const ref = transitionRefOf(field, transition.from, transition.to);
    return (checks ?? []).some((c) => asksAHuman(c) && c.on.some((t) => typeof t === 'object' && t !== null && (t as { transition?: unknown }).transition === ref));
}

interface FieldLike {
    readonly name: string;
    readonly type: string;
    readonly references?: string;
    /** A `currency` field's `default_currency` and `currency_codes`: what it can hold (`currenciesOfField`). */
    readonly config?: Readonly<Record<string, unknown>>;
    readonly constraints?: unknown;
    readonly required?: boolean | undefined;
    readonly binding?: unknown;
    /** Present, and not `null`, on a computed field: what an outcome's `set` never copies. */
    readonly compute?: unknown;
    readonly options?: readonly unknown[] | undefined;
    readonly transitions?: ReadonlyArray<TransitionLike>;
}

interface TransitionLike {
    readonly from: string;
    readonly to: string;
    /** Whether a check on this transition asks a person (`approved_by: actor | others`), derived from the entity's checks. */
    readonly asked?: boolean;
    readonly requires_reason?: boolean;
    readonly opens?: Opens;
}

interface LinesLike { readonly from: string; readonly description: string; readonly quantity: string; readonly unit_amount: string }

interface BlockLike {
    readonly service: string;
    readonly lines?: LinesLike;
    /** A checkout's `currency` path, or a refund's `{ kind: full }`, `{ kind: from, from }` or `{ kind: lines, lines }`. */
    readonly amount?: string | { readonly kind: 'full' } | { readonly kind: 'from'; readonly from: string } | { readonly kind: 'lines'; readonly lines: LinesLike };
    readonly payer?: string;
    /** What a subscription is for, or moves to. */
    readonly item?: string;
    /** How many of the item a change asks for. */
    readonly quantity?: { readonly kind: 'current' } | { readonly kind: 'from'; readonly from: string };
    readonly outcomes: Readonly<Partial<Record<string, PaymentOutcome>>>;
}

/** The contract as this pass reads it: a parsed document, or `storedContractShapeOf` a stored one. */
export interface PaymentTransitionShape {
    readonly entities: ReadonlyArray<{ readonly name: string; readonly fields: readonly FieldLike[]; readonly checks?: ReadonlyArray<AskingCheck> | undefined }>;
    readonly roles: ReadonlyArray<{ readonly name: string }>;
    /** Who takes a transition is its `update` grants'. */
    readonly authorization?: AuthorizationConfig | undefined;
    readonly payments?: { readonly services: ReadonlyArray<{ readonly name: string; readonly modes: readonly string[]; readonly currency: string }> };
}

type Path = Array<string | number>;

/** Where an issue sits, in the words a refusal reads: `orders.status cart → awaiting_payment checkout.outcomes.failed`. */
const where = (entity: string, field: string, transition: TransitionLike, path: Path): string =>
    `${entity}.${field} ${transition.from} → ${transition.to} ${path.join('.')}`;

/** The field a path names, from `entity`, through single references; or why it names none. */
function resolvePath(
    entities: ReadonlyMap<string, ReadonlyMap<string, FieldLike>>,
    entity: string,
    path: string,
): { readonly field: FieldLike } | { readonly error: string } {
    const segments = path.split('.');
    let current = entity;
    for (let i = 0; i < segments.length; i++) {
        const field = entities.get(current)?.get(segments[i]);
        if (field === undefined) return { error: `\`${current}\` has no field \`${segments[i]}\`` };
        if (i === segments.length - 1) return { field };
        if (field.type !== 'reference' || field.references === undefined) {
            return { error: `\`${current}.${field.name}\` is a field of type \`${field.type}\`, not a reference to read through` };
        }
        current = field.references;
    }
    return { error: 'an empty path' };
}

/** Whether a record's field holds one value from its create on: always present, and never written again once set. */
const neverMoves = (field: FieldLike): boolean =>
    field.required === true && typeof field.binding === 'object' && field.binding !== null && 'immutable_after_set' in field.binding;

/**
 * Every field a block's charge is read from, as `<entity>.<field>`: those its paths name and read through, and what the
 * computed ones among them are computed from. An expression that does not parse reads nothing here: the expression
 * validator refuses it.
 */
function chargedFieldsOf(entities: ReadonlyMap<string, ReadonlyMap<string, FieldLike>>, subject: string, block: BlockLike): ReadonlySet<string> {
    const read = new Set<string>();
    const visit = (entity: string, name: string): FieldLike | undefined => {
        const field = entities.get(entity)?.get(name);
        const key = `${entity}.${name}`;
        if (field === undefined || read.has(key)) return field;
        read.add(key);
        const { compute } = field;
        if (typeof compute !== 'object' || compute === null || !('expression' in compute) || typeof compute.expression !== 'string') return field;
        let dependencies: FieldDependency[];
        try {
            dependencies = extractDependencies(parseExpression(compute.expression));
        } catch {
            return field;
        }
        for (const dependency of dependencies) {
            if (dependency.entity === undefined) {
                visit(entity, dependency.field);
                continue;
            }
            // A reference of this entity read through, or an entity named itself (a reverse aggregation, a single record).
            const through = dependency.backRef === undefined ? visit(entity, dependency.entity) : undefined;
            visit(through?.references ?? dependency.entity, dependency.field);
        }
        return field;
    };
    const follow = (entity: string, path: string | undefined): void => {
        let current: string | undefined = entity;
        for (const segment of path?.split('.') ?? []) {
            if (current === undefined) return;
            current = visit(current, segment)?.references;
        }
    };
    const followLines = (lines: LinesLike | undefined): void => {
        if (lines === undefined) return;
        const at = lines.from.indexOf('@');
        const element = at > 0 ? lines.from.slice(0, at) : visit(subject, lines.from)?.references;
        if (element === undefined) return;
        for (const path of [lines.description, lines.quantity, lines.unit_amount]) follow(element, path);
    };
    const { amount, quantity } = block;
    followLines(block.lines);
    follow(subject, block.item);
    if (typeof amount === 'string') follow(subject, amount);
    else if (amount?.kind === 'from') follow(subject, amount.from);
    else if (amount?.kind === 'lines') followLines(amount.lines);
    if (quantity?.kind === 'from') follow(subject, quantity.from);
    return read;
}

/** The states a field declares, when it lists them (a field a fragment declares without its options does not). */
function stateNamesOf(field: FieldLike): ReadonlySet<string> | undefined {
    if (!Array.isArray(field.options) || field.options.length === 0) return undefined; // field-type:concrete — a state machine's field is an enum
    const names = field.options.map((o) => (typeof o === 'string' ? o : (o as { value?: string }).value ?? ''));
    return new Set(names);
}

/** The refusals of every payment block in a contract; `[]` when it declares none or all hold. */
export function paymentTransitionViolations(contract: PaymentTransitionShape, contributed: ContributedNameSet = NO_CONTRIBUTED_NAMES): string[] {
    const entities = new Map(contract.entities.map((e) => [e.name, new Map(e.fields.map((f) => [f.name, f]))]));
    const roles = new Set([...contract.roles.map((r) => r.name), ...contributed.roles]);
    const services = new Map((contract.payments?.services ?? []).map((s) => [s.name, s]));
    const refusals: string[] = [];
    let place: { entity: string; field: string; transition: TransitionLike } | undefined;
    /** The service the block being judged names, when it is declared: the currency its amounts are held to. */
    let blockService: { readonly name: string; readonly currency: string } | undefined;
    const issue = (path: Path, message: string): void => {
        refusals.push(place === undefined ? message : `${where(place.entity, place.field, place.transition, path)}: ${message}`);
    };

    /** Design §4.4, refusals 2 and 8: an amount is a `currency` field of a record, never a literal or a model's input. */
    const requireType = (path: Path, entity: string, fieldPath: string, type: string, what: string): FieldLike | undefined => {
        const resolved = resolvePath(entities, entity, fieldPath);
        if ('error' in resolved) {
            issue(path, `${what} \`${fieldPath}\` reads nothing: ${resolved.error}`);
            return undefined;
        }
        if (resolved.field.type !== type) {
            issue(path, `${what} \`${fieldPath}\` is of type \`${resolved.field.type}\`, and it must be a \`${type}\` field of a record`);
            return undefined;
        }
        // A currency the service does not charge in is refused here, when the field CAN hold one, not when a customer pays.
        const service = blockService;
        if (type === 'currency' && service !== undefined) {
            const held = currenciesOfField(resolved.field);
            if (held.some((code) => code !== service.currency)) {
                issue(path, `${what} \`${fieldPath}\` can hold ${held.join(', ')}, and service \`${service.name}\` charges in ${service.currency}: declare \`constraints.currency_codes: [${service.currency}]\` on the field (and a \`config.default_currency\` that is one of them), or charge it through a service of its own currency`);
            }
        }
        return resolved.field;
    };

    const checkLines = (path: Path, entity: string, lines: LinesLike): void => {
        // `<entity>@<reference>`: the rows of `<entity>` whose `<reference>` points at this subject, read in reverse.
        const at = lines.from.indexOf('@');
        if (at > 0) {
            const reverse = lines.from.slice(0, at);
            const referenceName = lines.from.slice(at + 1);
            const back = entities.get(reverse)?.get(referenceName);
            if (back === undefined || back.type !== 'reference' || back.references !== entity) {
                issue([...path, 'from'], `\`${lines.from}\` must name a \`reference\` field of \`${reverse}\` that points at \`${entity}\`${back === undefined ? ', and there is none' : `, and \`${referenceName}\` is of type \`${back.type}\`${back.references === undefined ? '' : ` to \`${back.references}\``}`}`);
                return;
            }
            checkLineElement(path, reverse, lines);
            return;
        }
        const from = entities.get(entity)?.get(lines.from);
        if (from === undefined || from.type !== 'reference[]' || from.references === undefined) {
            issue([...path, 'from'], `lines come from a \`reference[]\` field of \`${entity}\`, or an \`<entity>@<reference>\` that points at it, and \`${lines.from}\` is ${from === undefined ? 'no field of it' : `of type \`${from.type}\``}`);
            return;
        }
        checkLineElement(path, from.references, lines);
    };

    const checkLineElement = (path: Path, element: string, lines: LinesLike): void => {
        const description = resolvePath(entities, element, lines.description);
        if ('error' in description) issue([...path, 'description'], `a line's description \`${lines.description}\` reads nothing: ${description.error}`);
        requireType([...path, 'quantity'], element, lines.quantity, 'number', 'a line\'s quantity');
        requireType([...path, 'unit_amount'], element, lines.unit_amount, 'currency', 'a line\'s unit amount');
    };

    for (const entity of contract.entities) {
        for (const field of entity.fields) {
            const transitions = (field.transitions ?? []).map((t): TransitionLike => ({ ...t, asked: askedOnEdge(entity.checks, field.name, t) }));
            for (const transition of transitions) {
                place = { entity: entity.name, field: field.name, transition };
                for (const { path, message } of operationIssues(transition)) issue(path, message);
                const declaration = transition.opens === undefined ? undefined : operationDeclaration(transition.opens.operation);
                if (declaration?.needsConfirmation === true && transition.asked !== true) {
                    issue(['opens'], `a transition that opens \`${declaration.name}\` needs a person to confirm it, so a check on it declares \`approved_by: actor\``);
                }
                const opened = opensOf(transition);
                if (opened !== undefined) {
                    const declared = stateNamesOf(field);
                    const { key, block } = opened;
                    const at: Path = ['opens'];
                    blockService = services.get(block.service);
                    checkService([...at, 'with'], operationDeclaration(opened.operation), block);
                    checkAmounts([...at, 'with'], block, entity.name);
                    if (block.item !== undefined) checkItem([...at, 'with', 'item'], entity.name, block.item);
                    if (block.payer !== undefined && block.payer !== 'owner' && !roles.has(block.payer)) {
                        issue([...at, 'with', 'payer'], `the payer is the record's \`owner\` or a declared role, and \`${block.payer}\` is neither`);
                    }
                    checkWaitingState(at, transition, transitions);
                    if (key === 'checkout') checkRefundExit(at, transition, block, transitions);
                    for (const [result, outcome] of Object.entries(block.outcomes)) {
                        if (outcome === undefined) continue;
                        const state = outcomeState(outcome);
                        if (declared !== undefined && !declared.has(state)) {
                            issue([...at, 'outcomes', result], `\`${state}\` is no state of \`${entity.name}.${field.name}\`, so this result could never be applied`);
                            continue;
                        }
                        checkOutcome([...at, 'outcomes', result], { key, block, result, opened: transition.to, origin: transition.from }, outcome, entity.name, field.name, transitions);
                    }
                }
            }
        }
    }
    return refusals;

    /**
     * The waiting state is derived to ONE origin: the state a transition's `opens` enters belongs to that transition alone, so
     * what leaves it can only lead back to where its operation was opened from. Two transitions opening into one state
     * would share outcome transitions (two of one operation that lead alike excepted), and a refund could then return to the origin of the other (the `refunding` that
     * led back to both `paid` and `awaiting_payment`). An operation on something already paid for (`actsOnPaid`) that failed changed nothing, so it returns to its own origin.
     */
    function checkWaitingState(at: Path, transition: TransitionLike, transitions: readonly TransitionLike[]): void {
        const mine = opensOf(transition);
        const leadsTo = (e: TransitionLike): string => JSON.stringify(Object.entries(opensOf(e)?.block.outcomes ?? {}).map(([result, outcome]) => [result, outcome === undefined ? null : outcomeState(outcome)]).sort());
        const declaration = mine === undefined ? undefined : operationDeclaration(mine.operation);
        // The outcomes of a checkout or a subscription leave its waiting state for where the charge ended, whichever transition opened it: two
        // into one state lead the same results to the same states, so they share the one derived set of transitions.
        const sharesOutcomes = (e: TransitionLike): boolean => declaration?.actsOnPaid === false && opensOf(e)?.key === mine?.key && leadsTo(e) === leadsTo(transition);
        const sharing = transitions.filter((e) => e !== transition && e.opens !== undefined && e.to === transition.to && !sharesOutcomes(e));
        if (sharing.length > 0) {
            issue(at, `the waiting state \`${transition.to}\` is also entered by \`${sharing.map((e) => `${e.from} → ${e.to}`).join(', ')}\`, which opens an operation: a waiting state is shared only by checkouts, or by subscriptions, that lead every result to the same state, and that of an operation on something already paid belongs to its transition alone, so its outcomes return to that transition's origin`);
        }
        if (mine === undefined || declaration?.actsOnPaid !== true) return;
        const failed = mine.block.outcomes['failed'];
        if (failed !== undefined && outcomeState(failed) !== transition.from) {
            issue([...at, 'outcomes', 'failed'], `a ${mine.key} that failed changed nothing, so it can only return to where it was opened from, \`${transition.from}\`, and not to \`${outcomeState(failed)}\``);
        }
    }

    /**
     * Design §4.4, refusal 11. A single charge whose outcome is refused leaves the record where its transition
     * entered it (a refused outcome rolls its move back), and nothing else would ever move it: the
     * retry's other exit is a confirmed refund, so a transition a check asks a person to take, with a `refund` block
     * must leave that state, on the checkout's own service. A subscription is outside the maintainer's ruling (its renewals leave the record `active`, from where a refund transition exists).
     */
    function checkRefundExit(at: Path, transition: TransitionLike, block: BlockLike, transitions: readonly TransitionLike[]): void {
        // A refund returns only the charge of its own block's service (`payments.md` §9), so the exit is one on THIS service.
        if (transitions.some((e) => {
            const refund = opensOf(e);
            return e.from === transition.to && e.asked === true && refund?.key === 'refund' && refund.block.service === block.service;
        })) return;
        issue(at, `a refused outcome leaves the record in \`${transition.to}\`, and a single charge's refund is the other exit from it: declare a transition from \`${transition.to}\`, confirmed by a check (\`approved_by: actor\`), that opens \`payments.refund\` on service \`${block.service}\``);
    }

    /** The service is declared, and is used for what the block opens (design §4.4, refusal 3). */
    function checkService(at: Path, declaration: OperationDeclaration | undefined, block: BlockLike): void {
        const service = services.get(block.service);
        if (service === undefined) {
            issue([...at, 'service'], `\`${block.service}\` is no service of \`payments.services[]\``);
            return;
        }
        const mode = declaration?.mode;
        if (mode !== undefined && !service.modes.includes(mode)) {
            issue([...at, 'service'], `service \`${block.service}\` is not used for \`${mode}\`, so it cannot ${mode === 'one_time' ? 'open a single charge' : 'run a subscription'}`);
        }
    }

    /** What a subscription is for is the record a `reference` field names, which the ledger holds as `<entity>:<id>`. */
    function checkItem(at: Path, entity: string, item: string): void {
        const resolved = resolvePath(entities, entity, item);
        if ('error' in resolved) issue(at, `the item \`${item}\` reads nothing: ${resolved.error}`);
        else if (resolved.field.type !== 'reference') issue(at, `the item \`${item}\` is of type \`${resolved.field.type}\`, and what a subscription is for is a \`reference\` field of a record`);
    }

    function checkAmounts(at: Path, block: BlockLike, entity: string): void {
        if (block.lines !== undefined) checkLines([...at, 'lines'], entity, block.lines);
        const amount = block.amount;
        if (typeof amount === 'string') {
            requireType([...at, 'amount'], entity, amount, 'currency', 'the amount');
        } else if (typeof amount === 'object' && amount.kind === 'from') {
            requireType([...at, 'amount', 'from'], entity, amount.from, 'currency', 'a partial refund\'s amount');
        } else if (typeof amount === 'object' && amount.kind === 'lines') {
            checkLines([...at, 'amount', 'lines'], entity, amount.lines);
        }
        if (block.quantity?.kind === 'from') requireType([...at, 'quantity', 'from'], entity, block.quantity.from, 'number', 'the quantity');
    }

    /**
     * Design §4.4, refusals 5 (second half), 6 and 7. The provider's event finds no person present,
     * so the state a result leads to is reached only by transitions the `payments` role alone takes, none
     * of which asks anyone to confirm or approve (a `failed` back to the state its transition left is judged by the transition
     * carrying the return alone); and what it sets is read off a stored field of the
     * record, the payment or the subscription, or is a constant — never anything the model wrote, and
     * never a computed field, whose sources the outcome's write cannot prove unmoved.
     */
    function checkOutcome(
        at: Path,
        from: { readonly key: PaymentBlockKey; readonly block: BlockLike; readonly result: string; readonly opened: string; readonly origin: string },
        outcome: PaymentOutcome,
        entity: string,
        field: string,
        transitions: readonly TransitionLike[],
    ): void {
        const state = outcomeState(outcome);
        const into = transitions.filter((e) => e.to === state);
        if (into.length === 0) {
            issue(at, `no transition of \`${entity}.${field}\` leads to \`${state}\`, so this result could never be applied; declare one the \`${PAYMENTS_ROLE}\` role alone takes`);
        } else if (state !== from.opened && !into.some((e) => e.from === from.opened)) {
            // The block's own answer finds the record where its transition left it: the result is applied
            // from that state, so a transition into the outcome from anywhere else could never be taken.
            issue(at, `the record is in \`${from.opened}\` when the provider answers, and no transition leads from \`${from.opened}\` to \`${state}\``);
        }
        // A `failed` result changed nothing, so returning the subject to the state its transition LEFT asserts
        // nothing about money, whoever else enters that state; only the transition that carries the return is
        // the `payments` role's. Every other result, and a `failed` leading anywhere else, is judged by
        // every transition into its state.
        const returnsToOrigin = from.result === 'failed' && state === from.origin;
        for (const transition of returnsToOrigin ? into.filter((e) => e.from === from.opened) : into) {
            const roles = rolesTakingTransition(contract.authorization, entity, field, `${transition.from}->${transition.to}`);
            // The derivation grants this transition to its outcome role and to nobody else, and an author cannot grant
            // that role (`authoredOperationViolations`): another role here is a grant the document wrote.
            if (roles.length !== 1 || roles[0] !== OPERATION_OUTCOME_ROLE) {
                issue(at, `the transition \`${transition.from}\` → \`${state}\` is where a payment's result leads, so the \`${PAYMENTS_ROLE}\` role alone takes it, and ${roles.length === 0 ? 'no role holds an `update` grant that opens it' : `its \`update\` grants open it to ${roles.join(', ')}`}`);
            }
            if (transition.asked === true) {
                issue(at, `the transition \`${transition.from}\` → \`${state}\` is where a payment's result leads, and no person is present at the provider's event, so no check on it can ask a person (\`approved_by: actor\` or \`others\`)`);
            }
            // Nor for a reason or a guard of its own: no person gives one, and a refused result is a
            // payment taken and never applied.
            if (transition.requires_reason === true) {
                issue(at, `the transition \`${transition.from}\` → \`${state}\` is where a payment's result leads, so it cannot require a reason: the provider's event gives none, and a result refused is a payment never applied`);
            }
        }
        (outcome.set ?? []).forEach((entry, i) => checkSet([...at, 'set', i], from, entity, field, entry));
    }

    function checkSet(
        at: Path, { key, block }: { readonly key: PaymentBlockKey; readonly block: BlockLike }, entity: string, stateField: string, entry: OutcomeSet,
    ): void {
        if (!entities.get(entity)?.has(entry.field)) issue([...at, 'field'], `\`${entity}\` has no field \`${entry.field}\` to set`);
        // The state moves by the outcome's transition, never by a set beside it.
        if (entry.field === stateField) issue([...at, 'field'], `\`${stateField}\` is the state the outcome moves by its transition, so a set cannot write it`);
        if (!('from' in entry)) return;
        const source = entry.from;
        const [head, member] = source.split('.');
        // A single charge and its refund are part of no subscription to read.
        const ofSubscription = key === 'subscribe' || key === 'change' || key === 'cancel';
        if (member === undefined) {
            const copied = entities.get(entity)?.get(head);
            if (copied === undefined) {
                issue([...at, 'from'], `\`${source}\` is no field of \`${entity}\`; a set reads the record, \`payment.<field>\` or \`subscription.<field>\`, or sets a \`value\``);
                return;
            }
            if (copied.compute !== undefined && copied.compute !== null) {
                // The outcome's write states the version of the row its copy was read at, which pins a
                // stored field and never what a computed one is computed from: a source another record
                // holds moves no version of this row (the maintainer's ruling of 2026-11-14).
                issue([...at, 'from'], `\`${source}\` is a computed field of \`${entity}\`, and a set copies only a stored field, which the outcome's write proves unmoved`);
                return;
            }
            // The record goes on being edited while the provider answers, so what it holds by then is not what was paid for: by this
            // block, or by another that charges the subscription it reports on (a renewal copying the plan a change is still to charge).
            const charging = [{ key, block }, ...subscriptionBlocksOf(entity, block.service)]
                .find((opened) => chargedFieldsOf(entities, entity, opened.block).has(`${entity}.${head}`));
            if (!neverMoves(copied) && charging !== undefined) {
                issue([...at, 'from'], `\`${source}\` is what the ${charging.key} is read from, and the record can change it before the provider answers, so the outcome would grant what was not charged: copy what was charged, ${ofSubscription ? '`subscription.item`, `subscription.quantity` or `subscription.amount`' : '`payment.amount`'}, or declare the field \`required\` with \`binding: { kind: immutable }\``);
            }
            return;
        }
        const readable: readonly string[] | undefined = head === 'payment' || (head === 'subscription' && ofSubscription) ? PAYMENT_SET_SOURCES[head] : undefined;
        if (readable === undefined) {
            issue([...at, 'from'], `\`${source}\` reads \`${head}\`, and a set reads only the record${ofSubscription ? ', the payment or the subscription' : ' or the payment'}`);
        } else if (!readable.includes(member)) {
            issue([...at, 'from'], `the ${head} carries no \`${member}\` to set from; it carries ${readable.join(', ')}`);
        } else if (source === 'subscription.item') {
            checkItemTarget([...at, 'field'], entity, block.service, entry.field);
        }
    }

    /** The blocks that charge the record's subscription of the service: those that open it and those that change it. */
    function subscriptionBlocksOf(entity: string, service: string): Array<{ readonly key: PaymentBlockKey; readonly block: BlockLike }> {
        return [...(entities.get(entity)?.values() ?? [])].flatMap((field) => (field.transitions ?? []).flatMap((transition) => {
            const opened = opensOf(transition);
            return opened !== undefined && (opened.key === 'subscribe' || opened.key === 'change') && opened.block.service === service ? [opened] : [];
        }));
    }

    /** What a subscription is for is a record, so only a `reference` to the entity its item is of can hold it. */
    function checkItemTarget(at: Path, entity: string, service: string, name: string): void {
        const target = entities.get(entity)?.get(name);
        if (target === undefined) return;
        if (target.type !== 'reference') {
            issue(at, `\`${name}\` is of type \`${target.type}\`, and what a subscription is for is a record, which a \`reference\` field holds`);
            return;
        }
        // The record's subscription of the service holds the item of whichever block opened or last changed it.
        const items = subscriptionBlocksOf(entity, service).flatMap(({ block }) => {
            const item = block.item === undefined ? undefined : resolvePath(entities, entity, block.item);
            return item === undefined || 'error' in item || item.field.references === undefined ? [] : [item.field.references];
        });
        const other = items.find((item) => item !== target.references);
        if (other !== undefined) issue(at, `\`${name}\` references \`${target.references}\`, and a subscription of \`${service}\` can be for a record of \`${other}\``);
    }
}
