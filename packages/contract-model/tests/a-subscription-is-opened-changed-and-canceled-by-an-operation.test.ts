// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * The operations on a subscription (`docs/policies/payments.md` §6): `payments.subscribe` opens one, and
 * `payments.change` and `payments.cancel` act on the live one. A subscription reports results after the state its
 * transition entered was left (a renewal, a past due period, its end), so those lead from every state the record may be
 * in while it lives, and a result that says nothing happened leads from its own waiting state alone.
 */
import { parse } from 'yaml';
import { SystemContractSchema } from '../src/parser/contract-schema';
import { paymentTransitionViolations } from '../src/parser/payment-transition-validators';
import { paymentKindOf } from '../src/parser/payment-transition-schemas';
import { authoredOperationViolations, deriveOperationEdges, derivedEdgesOf } from '../src/parser/derive-operation-edges';

const CLEAN = `
spec_version: "1.0"
metadata: { name: club }
payments:
  services:
    - { name: cuotas, provider: acme, modes: [recurring], currency: ARS }
    - { name: cobros, provider: acme, modes: [one_time], currency: ARS }
entities:
  - name: plans
    fields:
      - { name: name, type: string, required: true }
      - { name: price, type: currency, required: true, config: { default_currency: ARS } }
  - name: members
    fields:
      - { name: requested_plan, type: reference, references: plans }
      - { name: plan, type: reference, references: plans }
      - { name: period_end, type: datetime }
      - { name: seats, type: number }
      - { name: refund_amount, type: currency, config: { default_currency: ARS } }
      - { name: note, type: string }
      - name: plan_status
        type: enum
        options: [free, awaiting_payment, active, past_due, changing, canceling, refunding, frozen]
        default: free
        transitions:
          - name: free->awaiting_payment
            opens:
              operation: payments.subscribe
              with: { service: cuotas, item: requested_plan, amount: requested_plan.price, interval: P1M, payer: owner }
              outcomes:
                activated: { to: active, set: [{ field: plan, from: subscription.item }, { field: period_end, from: subscription.current_period_end }] }
                failed: { to: free }
                expired: { to: free }
                renewed: { to: active, set: [{ field: period_end, from: subscription.current_period_end }] }
                past_due: { to: past_due }
                canceled: { to: free }
          - name: active->changing
            opens:
              operation: payments.change
              with: { service: cuotas, item: requested_plan, amount: requested_plan.price, quantity: { kind: from, from: seats }, effective: period_end }
              outcomes: { changed: { to: active, set: [{ field: plan, from: subscription.item }] }, failed: { to: active } }
          - name: active->canceling
            opens:
              operation: payments.cancel
              with: { service: cuotas, effective: period_end }
              outcomes: { canceled: { to: free }, failed: { to: active } }
          - { name: free->frozen }
          - name: active->refunding
            opens:
              operation: payments.refund
              with: { service: cuotas, amount: { kind: from, from: refund_amount } }
              outcomes: { partially_refunded: { to: active }, refunded: { to: active }, failed: { to: active } }
    checks:
      - name: confirm
        on:
          - { kind: transition, transition: 'plan_status.active->changing' }
          - { kind: transition, transition: 'plan_status.active->canceling' }
          - { kind: transition, transition: 'plan_status.active->refunding' }
        expression: 'true'
        approved_by: actor
        message: confirm
`;

type Doc = Record<string, any>;

const fieldOf = (doc: Doc, name: string): Doc => (doc.entities[1].fields as Doc[]).find((field) => field.name === name) as Doc;
const refundStep = (doc: Doc): Doc => (statusOf(doc).transitions as Doc[]).find((t) => t.opens?.operation === 'payments.refund') as Doc;
const statusOf = (doc: Doc): Doc => (doc.entities[1].fields as Doc[]).find((field) => field.name === 'plan_status') as Doc;
const step = (doc: Doc, name: string): Doc => (statusOf(doc).transitions as Doc[]).find((transition) => transition.name === name) as Doc;
const SUBSCRIBE = 'free->awaiting_payment';
const CHANGE = 'active->changing';
const CANCEL = 'active->canceling';

function parsed(edit: (doc: Doc) => void = () => undefined): ReturnType<typeof SystemContractSchema.safeParse> {
    const doc = parse(CLEAN) as Doc;
    edit(doc);
    return SystemContractSchema.safeParse(doc);
}

function messagesOf(edit: (doc: Doc) => void): string[] {
    const result = parsed(edit);
    if (!result.success) return result.error.issues.map((issue) => issue.message);
    const authored = authoredOperationViolations(result.data);
    return authored.length > 0 ? authored : paymentTransitionViolations(deriveOperationEdges(result.data));
}

function derived(edit?: (doc: Doc) => void): string[] {
    const result = parsed(edit);
    if (!result.success) throw new Error(result.error.message);
    return derivedEdgesOf(result.data).map(({ from, to }) => `${from}->${to}`).sort();
}

describe('the transitions a subscription derives', () => {
    it('the clean contract publishes, so every refusal below is the edit\'s', () => {
        expect(messagesOf(() => undefined)).toEqual([]);
    });

    it('keeps the subscription\'s quantity when a change names none, a value a contract can write', () => {
        const result = parsed((d) => { delete step(d, CHANGE).opens.with.quantity; });
        if (!result.success) throw new Error(result.error.message);
        expect(step(result.data, CHANGE).opens.with.quantity).toEqual({ kind: 'current' });
    });

    it('leads what the provider reports while it lives from every state the record may be in, and what says nothing happened from its waiting state', () => {
        const all = derived();
        const from = (to: string): string[] => all.filter((name) => name.endsWith(`->${to}`)).map((name) => name.split('->')[0] as string);
        const LIVE = ['active', 'awaiting_payment', 'canceling', 'changing', 'past_due', 'refunding'];
        // Renewed, changed: `active` itself takes no transition.
        expect(from('active')).toEqual(LIVE.filter((state) => state !== 'active'));
        expect(from('past_due')).toEqual(LIVE.filter((state) => state !== 'past_due'));
        expect(from('free')).toEqual(LIVE);
        // A state the subscription never leaves the record in is led nowhere.
        expect(all.filter((name) => name.startsWith('frozen->') || name.startsWith('free->'))).toEqual([]);
    });

    it('leads an opening that never started, and an act the provider refused, from its waiting state alone', () => {
        const all = derived((doc) => {
            statusOf(doc).options.push('declined');
            step(doc, SUBSCRIBE).opens.outcomes.failed = { to: 'declined' };
        });
        expect(all.filter((name) => name.endsWith('->declined'))).toEqual(['awaiting_payment->declined']);
    });

    it('leads a single charge\'s results from its waiting state alone, a subscription beside it or not', () => {
        const all = derived((doc) => {
            statusOf(doc).options.push('paying', 'paid');
            statusOf(doc).transitions.push({
                name: 'free->paying',
                opens: { operation: 'payments.checkout', with: { service: 'cobros', amount: 'refund_amount', payer: 'owner' }, outcomes: { succeeded: { to: 'paid' } } },
            });
        });
        expect(all.filter((name) => name.endsWith('->paid'))).toEqual(['paying->paid']);
    });

    it('refuses an author\'s own transition where a later result leads', () => {
        expect(messagesOf((doc) => { statusOf(doc).transitions.push({ name: 'past_due->active' }); }).join('\n'))
            .toMatch(/past_due->active: this transition is derived by an `opens` whose outcome leads there/);
    });
});

describe('an operation on a subscription is refused where it could not be carried out', () => {
    it.each<[string, (doc: Doc) => void, RegExp]>([
        ['a subscription on a service used for single charges', (d): void => { step(d, SUBSCRIBE).opens.with.service = 'cobros'; }, /service `cobros` is not used for `recurring`, so it cannot run a subscription/],
        ['a change on a service used for single charges', (d): void => { step(d, CHANGE).opens.with.service = 'cobros'; }, /`cobros` is not used for `recurring`/],
        ['a subscription with no interval', (d): void => { delete step(d, SUBSCRIBE).opens.with.interval; }, /./],
        ['an interval of two units', (d): void => { step(d, SUBSCRIBE).opens.with.interval = 'P1M15D'; }, /an ISO 8601 period of one unit/],
        ['an interval of no time', (d): void => { step(d, SUBSCRIBE).opens.with.interval = 'P0M'; }, /an ISO 8601 period of one unit/],
        ['a cancellation that does not say when', (d): void => { delete step(d, CANCEL).opens.with.effective; }, /./],
        ['an item that references no record', (d): void => { step(d, SUBSCRIBE).opens.with.item = 'note'; }, /the item `note` is of type `string`, and what a subscription is for is a `reference` field/],
        ['an item the record lacks', (d): void => { step(d, CHANGE).opens.with.item = 'tier'; }, /the item `tier` reads nothing: `members` has no field `tier`/],
        ['an amount that is no currency', (d): void => { step(d, SUBSCRIBE).opens.with.amount = 'seats'; }, /the amount `seats` is of type `number`/],
        ['a quantity that is no number', (d): void => { step(d, CHANGE).opens.with.quantity = { kind: 'from', from: 'note' }; }, /the quantity `note` is of type `string`/],
        ['a subscription saying nothing of `expired`', (d): void => { delete step(d, SUBSCRIBE).opens.outcomes.expired; }, /says where each result of `payments.subscribe` leads, and it says nothing of 'expired'/],
        ['a subscription naming a single charge\'s result', (d): void => { step(d, SUBSCRIBE).opens.outcomes.succeeded = { to: 'active' }; }, /Unrecognized key: "succeeded"/],
        ['a change no check asks a person to confirm', (d): void => { d.entities[1].checks[0].on.splice(0, 1); }, /opens `payments.change` needs a person to confirm it/],
        ['a cancellation no check asks a person to confirm', (d): void => { d.entities[1].checks[0].on.splice(1, 1); }, /opens `payments.cancel` needs a person to confirm it/],
        ['a refused change that leads away from where it was opened', (d): void => { step(d, CHANGE).opens.outcomes.failed = { to: 'free' }; }, /a change that failed changed nothing, so it can only return to where it was opened from, `active`/],
        ['a change and a cancellation sharing a waiting state', (d): void => {
            step(d, CANCEL).name = 'active->changing';
            statusOf(d).transitions.find((t: Doc) => t.opens?.operation === 'payments.change').name = 'past_due->changing';
        }, /the waiting state `changing` is also entered by/],
        ['a set reading a field the subscription lacks', (d): void => { step(d, SUBSCRIBE).opens.outcomes.renewed.set = [{ field: 'note', from: 'subscription.card' }]; }, /the subscription carries no `card` to set from/],
        // What an outcome grants is what was charged, never what the record holds by the time the provider answers.
        ['an activation copying the field its item was read from', (d): void => { step(d, SUBSCRIBE).opens.outcomes.activated.set[0].from = 'requested_plan'; }, /`requested_plan` is what the subscribe is read from, .* copy what was charged, `subscription.item`/],
        ['a change copying the field its quantity was read from', (d): void => { step(d, CHANGE).opens.outcomes.changed.set.push({ field: 'note', from: 'seats' }); }, /`seats` is what the change is read from/],
        ['a renewal copying the field a change of its subscription is read from', (d): void => {
            d.entities[1].fields.push({ name: 'next_plan', type: 'reference', references: 'plans' });
            Object.assign(step(d, CHANGE).opens.with, { item: 'next_plan', amount: 'next_plan.price' });
            step(d, SUBSCRIBE).opens.outcomes.renewed.set.push({ field: 'plan', from: 'next_plan' });
        }, /`next_plan` is what the change is read from/],
        ['a refund copying the field its amount was read from', (d): void => { refundStep(d).opens.outcomes.refunded.set = [{ field: 'note', from: 'refund_amount' }]; }, /`refund_amount` is what the refund is read from, .* copy what was charged, `payment.amount`/],
        ['a copied field that never moves once set, but may be set late', (d): void => {
            step(d, SUBSCRIBE).opens.outcomes.activated.set[0].from = 'requested_plan';
            fieldOf(d, 'requested_plan').binding = { kind: 'immutable' };
        }, /`requested_plan` is what the subscribe is read from/],
        ['an item set on a field that holds no record', (d): void => { step(d, SUBSCRIBE).opens.outcomes.activated.set[0].field = 'note'; }, /`note` is of type `string`, and what a subscription is for is a record/],
        ['an item set on a reference to another entity', (d): void => { fieldOf(d, 'plan').references = 'members'; }, /`plan` references `members`, and a subscription of `cuotas` can be for a record of `plans`/],
    ])('refuses %s', (_label, edit, expected) => {
        const messages = messagesOf(edit);
        expect(messages.join('\n')).toMatch(expected);
    });

    it('admits an outcome copying a charged field that is required and never moves once set', () => {
        expect(messagesOf((d) => {
            step(d, SUBSCRIBE).opens.outcomes.activated.set[0].from = 'requested_plan';
            Object.assign(fieldOf(d, 'requested_plan'), { required: true, binding: { kind: 'immutable' } });
        })).toEqual([]);
    });
});

describe('paymentKindOf: how a provider carries out what a transition opens', () => {
    const now = { effective: 'immediately' } as const;
    const later = { effective: 'period_end' } as const;
    it.each([
        ['in place, by a provider that prorates', { proration: true, deferred_start: false }, now, 'change'],
        ['in place at the period\'s end too', { proration: true, deferred_start: true }, later, 'change'],
        ['by another subscription, where one can only start later', { proration: false, deferred_start: true }, later, 'replace'],
        ['in no way at once, where one can only start later', { proration: false, deferred_start: true }, now, undefined],
        ['in no way, by a provider that offers neither', { proration: false, deferred_start: false }, later, undefined],
        ['in no way, by a provider that declares no offer', undefined, later, undefined],
    ])('carries out a change %s', (_label, offer, block, kind) => {
        expect(paymentKindOf({ key: 'change', block }, offer)).toBe(kind);
    });

    it('is the operation\'s own kind for every other one, whatever the provider offers', () => {
        for (const key of ['checkout', 'refund', 'subscribe', 'cancel'] as const) expect(paymentKindOf({ key, block: later }, undefined)).toBe(key);
    });
});
