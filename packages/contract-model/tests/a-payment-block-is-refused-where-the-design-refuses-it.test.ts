// SPDX-License-Identifier: MIT
// Copyright 2026 Nicolas Moreno
/**
 * A transition's `opens` of an operation of an installed capability, and the publish refusals of design
 * §4.4 that the contract judges (refusals 2–8 and 11; 1 and 9 read the installed set and are the persistence seam's, 10 is
 * `a-contract-names-no-destination`). An operation's shape is the parser's; what reads the rest of the
 * contract is `paymentTransitionViolations`, which publish runs over the contract a tenant would hold (the transitions its
 * `opens` derive materialized) and contract-validate over a whole document. One clean contract, and for
 * each refusal the smallest edit that makes it, refused with a message naming why, so each clause
 * fails if its refusal is removed.
 */
import { parse, stringify } from 'yaml';
import { SystemContractSchema } from '../src/parser/contract-schema';
import { paymentTransitionViolations } from '../src/parser/payment-transition-validators';
import { opensOf } from '../src/parser/payment-transition-schemas';
import { authoredOperationViolations, deriveOperationEdges, derivedEdgeNames } from '../src/parser/derive-operation-edges';

/** A cart paid once and refundable: design §4.2. The transitions out of each waiting state are derived, so none is written. */
const CLEAN = `
spec_version: "1.0"
metadata: { name: shop }
roles:
  - name: store_manager
payments:
  services:
    - { name: cobros, provider: acme, modes: [one_time], currency: ARS }
entities:
  - name: products
    fields:
      - { name: name, type: string, required: true }
      - { name: price, type: currency, required: true, config: { default_currency: ARS } }
      - { name: label, type: string }
  - name: order_items
    fields:
      - { name: product, type: reference, references: products, required: true }
      - { name: order, type: reference, references: orders }
      - { name: quantity, type: number, required: true }
      - { name: subtotal, type: currency, config: { default_currency: ARS }, compute: { expression: 'product.price * quantity', strategy: read } }
  - name: orders
    fields:
      - { name: items, type: 'reference[]', references: order_items }
      - { name: delivery_fee, type: currency, config: { default_currency: ARS } }
      - { name: refund_amount, type: currency, config: { default_currency: ARS } }
      - { name: total_amount, type: currency, config: { default_currency: ARS }, compute: { expression: 'items.sum(subtotal)', strategy: read } }
      - { name: note, type: string }
      - { name: shouted_note, type: string, compute: { expression: 'note', strategy: read } }
      - name: status
        type: enum
        options: [cart, awaiting_payment, paid, payment_failed, cancelled, refunding, refunding_charge, refunded]
        default: cart
        transitions:
          - name: cart->awaiting_payment
            taken_by: [owner]
            opens:
              operation: payments.checkout
              with:
                service: cobros
                lines: { from: items, description: product.name, quantity: quantity, unit_amount: product.price }
                payer: owner
              outcomes: { succeeded: { to: paid }, failed: { to: payment_failed }, expired: { to: cancelled } }
          - name: awaiting_payment->refunding_charge
            taken_by: [store_manager]
            opens:
              operation: payments.refund
              with: { service: cobros, amount: { kind: 'full' } }
              outcomes: { refunded: { to: refunded }, failed: { to: awaiting_payment } }
          - name: paid->refunding
            taken_by: [store_manager]
            opens:
              operation: payments.refund
              with: { service: cobros, amount: { kind: 'from', from: refund_amount } }
              outcomes: { partially_refunded: { to: paid }, refunded: { to: refunded }, failed: { to: paid } }
    checks:
      - { name: confirm_awaiting_payment_to_refunding_charge, on: [{ kind: 'transition', transition: 'status.awaiting_payment->refunding_charge' }], expression: 'true', approved_by: actor, message: confirm }
      - { name: confirm_paid_to_refunding, on: [{ kind: 'transition', transition: 'status.paid->refunding' }], expression: 'true', approved_by: actor, message: confirm }
`;

type Doc = Record<string, any>;

function fieldNamed(doc: Doc, name: string): Doc {
    const field = (doc.entities as Doc[]).flatMap((e: Doc) => e.fields as Doc[]).find((x: Doc) => x.name === name);
    if (field === undefined) throw new Error(`the fixture declares no field ${name}`);
    return field;
}

function transition(doc: Doc, entity: string, from: string, to: string): Doc {
    const e = (doc.entities as Doc[]).find((x) => x.name === entity) as Doc;
    const field = (e.fields as Doc[]).find((f) => f.transitions) as Doc;
    return (field.transitions as Doc[]).find((t) => t.name === `${from}->${to}`) as Doc;
}

/** The check asking a person to confirm a transition of `status`: a refund is a person's act, so one is declared on it. */
function confirmCheck(d: Doc, from: string, to: string): Doc {
    const orders = (d.entities as Doc[]).find((x) => x.name === 'orders') as Doc;
    const check = { name: `confirm_${from}_to_${to}`, on: [{ kind: 'transition', transition: `status.${from}->${to}` }], expression: 'true', approved_by: 'actor', message: 'confirm' };
    (orders.checks as Doc[]).push(check);
    return check;
}

function checkOn(d: Doc, from: string, to: string): Doc {
    const orders = (d.entities as Doc[]).find((x) => x.name === 'orders') as Doc;
    return (orders.checks as Doc[]).find((c) => c.on[0].transition === `status.${from}->${to}`) as Doc;
}

function statusOf(d: Doc): Doc {
    const orders = (d.entities as Doc[]).find((x) => x.name === 'orders') as Doc;
    return (orders.fields as Doc[]).find((f) => f.transitions) as Doc;
}

/**
 * A refund opened from `kitchen`, a state a person also enters (`paid → kitchen`), whose `failed` leads back to
 * it by the transition the refund derives, which the role `payments` alone takes. Its other results lead to `paid` and `refunded`.
 */
function kitchenRefund(d: Doc): void {
    const status = statusOf(d);
    status.options.push('kitchen');
    (status.transitions as Doc[]).push({ name: 'paid->kitchen', taken_by: ['store_manager'] });
    const refund = transition(d, 'orders', 'paid', 'refunding');
    refund.name = 'kitchen->refunding';
    checkOn(d, 'paid', 'refunding').on = [{ kind: 'transition', transition: 'status.kitchen->refunding' }];
    refund.opens.outcomes.failed = { to: 'kitchen' };
}

/**
 * A `partially_refunded` state only `payments` enters, from which a person opens a refund of the balance
 * (`partially_refunded → refunding_balance`), its results leading back to `partially_refunded` or on to `refunded`.
 */
function partiallyRefundedState(d: Doc): void {
    const status = statusOf(d);
    status.options.push('partially_refunded', 'refunding_balance');
    transition(d, 'orders', 'paid', 'refunding').opens.outcomes = { partially_refunded: { to: 'partially_refunded' }, refunded: { to: 'refunded' }, failed: { to: 'paid' } };
    (status.transitions as Doc[]).push({
        name: 'partially_refunded->refunding_balance', taken_by: ['store_manager'],
        opens: { operation: 'payments.refund', with: { service: 'cobros', amount: { kind: 'from', from: 'refund_amount' } }, outcomes: { partially_refunded: { to: 'partially_refunded' }, refunded: { to: 'refunded' }, failed: { to: 'partially_refunded' } } },
    });
    confirmCheck(d, 'partially_refunded', 'refunding_balance');
}

/**
 * WHO TAKES A TRANSITION is an `update` grant with `transitions:`. The fixtures say it on the transition as `taken_by`, which this turns into
 * the grants a contract states, so an edit that changes who takes a transition stays one line.
 */
function withGrants(doc: Doc): Doc {
    const grants = new Map<string, Map<string, string[]>>();
    for (const entity of (doc.entities ?? []) as Doc[]) {
        for (const field of (entity.fields ?? []) as Doc[]) {
            for (const t of (field.transitions ?? []) as Doc[]) {
                for (const role of (t.taken_by ?? []) as string[]) {
                    const byEntity = grants.get(role) ?? new Map<string, string[]>();
                    byEntity.set(entity.name, [...(byEntity.get(entity.name) ?? []), `${String(field.name)}.${String(t.name)}`]);
                    grants.set(role, byEntity);
                }
                delete t.taken_by;
            }
        }
    }
    doc.authorization = [...grants].map(([role, byEntity]) => ({
        role,
        grants: [...byEntity].map(([entity, transitions]) => ({
            on: `records/${entity}`,
            // A transition lives inside the field it moves: the fields are the state fields the role takes, each with its transitions.
            actions: [{ update: { fields: { kind: 'only', only: [...new Set(transitions.map((t) => t.split('.')[0] as string))].map((field) => ({
                field,
                transitions: { kind: 'only', only: transitions.filter((t) => t.startsWith(`${field}.`)).map((t) => ({ transition: t.slice(field.length + 1) })) },
            })) } } }],
        })),
    }));
    return doc;
}

/** What publish says of a document: the schema, what was authored beside what is derived, then the judgement over the contract it would hold. */
function messagesOf(edit: (doc: Doc) => void): string[] {
    const doc = parse(CLEAN) as Doc;
    edit(doc);
    const result = SystemContractSchema.safeParse(parse(stringify(withGrants(doc))));
    if (!result.success) return result.error.issues.map((i) => i.message);
    const authored = authoredOperationViolations(result.data);
    return authored.length > 0 ? authored : paymentTransitionViolations(deriveOperationEdges(result.data));
}

describe('an `opens` is refused where design §4.4 refuses it', () => {
    it('the clean contract parses, so every refusal below is the edit\'s', () => {
        expect(messagesOf(() => undefined)).toEqual([]);
    });

    it('a fragment naming a service it does not declare parses, because publish judges it against the stored services', () => {
        const doc = parse(CLEAN) as Doc;
        delete doc.payments;
        withGrants(doc);
        expect(SystemContractSchema.safeParse(doc).success).toBe(true);
        expect(paymentTransitionViolations(deriveOperationEdges(SystemContractSchema.parse(doc))).join('\n')).toMatch(/`cobros` is no service of `payments.services\[\]`/);
    });

    it('derives the transitions out of a waiting state and the role that takes them, and an author wrote neither', () => {
        const contract = deriveOperationEdges(SystemContractSchema.parse(parse(stringify(withGrants(parse(CLEAN) as Doc)))));
        const status = contract.entities.find((e) => e.name === 'orders')!.fields.find((f) => f.name === 'status')!;
        expect([...derivedEdgeNames(status)].sort()).toEqual([
            'awaiting_payment->payment_failed', 'awaiting_payment->paid', 'awaiting_payment->cancelled', 'refunding->paid', 'refunding->refunded', 'refunding_charge->awaiting_payment', 'refunding_charge->refunded',
        ].sort());
        const grant = JSON.stringify((contract.authorization ?? []).find((r) => r.role === 'payments'));
        expect(grant).toContain('refunding_charge->awaiting_payment');
    });

    it('admits a full refund saying where `refunded` and `failed` lead, and a set copying a stored field', () => {
        expect(messagesOf((d): void => {
            const r = transition(d, 'orders', 'paid', 'refunding').opens;
            r.with.amount = { kind: 'full' };
            r.outcomes = { refunded: { to: 'refunded' }, failed: { to: 'paid' } };
            transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'refund_amount', from: 'delivery_fee' }] };
        })).toEqual([]);
    });

    it('admits a total summed over a collection\'s currency lines as an amount: a computed currency is a currency field', () => {
        expect(messagesOf((d): void => { transition(d, 'orders', 'paid', 'refunding').opens.with.amount = { kind: 'from', from: 'total_amount' }; })).toEqual([]);
    });

    it('admits a refund transition out of `partially_refunded`, so a balance is refunded by another', () => {
        expect(messagesOf(partiallyRefundedState)).toEqual([]);
    });

    describe('a `failed` result may return the subject to the state its transition left', () => {
        it('publishes whoever else may enter that state, the transition carrying the return being the derived one', () => {
            expect(messagesOf(kitchenRefund)).toEqual([]);
        });

        it.each<[string, (doc: Doc) => void, RegExp]>([
            ['a `partially_refunded` into a state a person enters', (d): void => { transition(d, 'orders', 'kitchen', 'refunding').opens.outcomes.partially_refunded = { to: 'kitchen' }; }, /the `payments` role alone takes it, and its `update` grants open it to store_manager/],
            ['a `refunded` into a state a person enters', (d): void => { transition(d, 'orders', 'kitchen', 'refunding').opens.outcomes.refunded = { to: 'kitchen' }; }, /the `payments` role alone takes it, and its `update` grants open it to store_manager/],
        ])('still refuses %s', (_why, edit, message) => {
            expect(messagesOf((d): void => { kitchenRefund(d); edit(d); }).join('\n')).toMatch(message);
        });
    });

    describe('a waiting state belongs to one transition, and what leaves it is derived', () => {
        it('refuses two transitions opening into one waiting state: a refund could return to the other\'s origin', () => {
            const messages = messagesOf((d): void => {
                const status = statusOf(d);
                status.options.push('kitchen');
                (status.transitions as Doc[]).push({ name: 'kitchen->refunding', taken_by: ['store_manager'], opens: { operation: 'payments.refund', with: { service: 'cobros', amount: { kind: 'full' } }, outcomes: { refunded: { to: 'refunded' }, failed: { to: 'kitchen' } } } });
                confirmCheck(d, 'kitchen', 'refunding');
            });
            expect(messages.join('\n')).toMatch(/the waiting state `refunding` is also entered by/);
        });

        /** A second checkout into `awaiting_payment`, its outcomes those of the first with `edit` applied. */
        const secondCheckout = (d: Doc, edit: (outcomes: Doc) => void): void => {
            const status = statusOf(d);
            status.options.push('retry');
            const copy = structuredClone(transition(d, 'orders', 'cart', 'awaiting_payment')) as Doc;
            copy.name = 'retry->awaiting_payment';
            edit(copy.opens.outcomes);
            (status.transitions as Doc[]).push(copy);
        };

        it('allows a second checkout into one waiting state when it leads every result to the same state', () => {
            expect(messagesOf((d): void => secondCheckout(d, () => undefined)).join('\n')).not.toMatch(/waiting state/);
        });

        it('refuses a second checkout into one waiting state that leads a result elsewhere', () => {
            expect(messagesOf((d): void => secondCheckout(d, (outcomes) => { outcomes.failed = { to: 'cart' }; })).join('\n')).toMatch(/the waiting state `awaiting_payment` is also entered by/);
        });

        it('refuses a refund whose `failed` leads anywhere but its origin', () => {
            expect(messagesOf((d): void => { transition(d, 'orders', 'paid', 'refunding').opens.outcomes.failed = { to: 'awaiting_payment' }; }).join('\n'))
                .toMatch(/a refund that failed changed nothing, so it can only return to where it was opened from, `paid`, and not to `awaiting_payment`/);
        });

        it('refuses an outcome transition an author wrote, whoever takes it', () => {
            expect(messagesOf((d): void => { (statusOf(d).transitions as Doc[]).push({ name: 'refunding->paid', taken_by: ['store_manager'] }); }).join('\n'))
                .toMatch(/refunding->paid: this transition is derived by an `opens` whose outcome leads there; do not write it/);
        });

        it('refuses a transition an author wrote into a waiting state', () => {
            expect(messagesOf((d): void => { (statusOf(d).transitions as Doc[]).push({ name: 'cart->refunding', taken_by: ['store_manager'] }); }).join('\n'))
                .toMatch(/`refunding` is the waiting state of an `opens` transition, which alone enters it/);
        });

        it('refuses grants of the role the outcomes are taken by', () => {
            expect(messagesOf((d): void => { (d.roles as Doc[]).push({ name: 'payments' }); (statusOf(d).transitions as Doc[]).push({ name: 'cart->cancelled', taken_by: ['payments'] }); }).join('\n'))
                .toMatch(/the `payments` role's grants are derived/);
        });
    });

    describe('a single charge is refundable from the state its transition enters (refusal 11)', () => {
        const dropRefundExit = (d: Doc): void => {
            const status = statusOf(d);
            status.transitions = (status.transitions as Doc[]).filter((t) => t.name !== 'awaiting_payment->refunding_charge');
        };
        const REFUSAL = /orders\.status cart → awaiting_payment opens: a refused outcome leaves the record in `awaiting_payment`/;

        it.each<[string, (doc: Doc) => void]>([
            ['no transition leaves the state', dropRefundExit],
            ['the refund is on another service than the charge', (d): void => {
                (d.payments as Doc).services.push({ name: 'reembolsos', provider: 'acme', modes: ['one_time'], currency: 'ARS' });
                transition(d, 'orders', 'awaiting_payment', 'refunding_charge').opens.with.service = 'reembolsos';
            }],
        ])('refuses a single charge when %s, naming the transition', (_label, edit) => {
            expect(messagesOf(edit).join('\n')).toMatch(REFUSAL);
        });
    });

    it('names the transition a refusal is about', () => {
        expect(messagesOf((d): void => { transition(d, 'orders', 'paid', 'refunding').opens.with.service = 'nope'; }))
            .toEqual(['orders.status paid → refunding opens.with.service: `nope` is no service of `payments.services[]`']);
    });

    describe('an operation reads only currency fields its service charges in', () => {
        it('refuses a field that can hold another currency, naming the transition, the field and the service', () => {
            const messages = messagesOf((d): void => { (d.payments as Doc).services[0].currency = 'EUR'; });
            expect(messages.join('\n')).toMatch(/can hold ARS, and service `cobros` charges in EUR: declare `constraints.currency_codes: \[EUR\]`/);
        });

        it('admits a field whose currency_codes name only the service\'s currency, with a default that is one of them', () => {
            expect(messagesOf((d): void => {
                (d.payments as Doc).services[0].currency = 'EUR';
                for (const f of ['price', 'subtotal', 'delivery_fee', 'refund_amount', 'total_amount']) {
                    const field = fieldNamed(d, f);
                    field.constraints = { currency_codes: ['EUR'] };
                    field.config = { default_currency: 'EUR' };
                }
            })).toEqual([]);
        });

        it('refuses a field one of whose codes is another currency', () => {
            const messages = messagesOf((d): void => { fieldNamed(d, 'refund_amount').constraints = { currency_codes: ['ARS', 'USD'] }; });
            expect(messages.join('\n')).toMatch(/can hold ARS, USD, and service `cobros` charges in ARS/);
        });
    });

    it('admits lines read from a reverse reference, `<entity>@<reference>`', () => {
        expect(messagesOf((d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.lines.from = 'order_items@order'; })).toEqual([]);
    });

    it.each<[string, (doc: Doc) => void, RegExp]>([
        // Refusal 2: an amount is a `currency` field of a record — not a string, not a literal.
        ['an amount reading nothing', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with = { service: 'cobros', amount: 'nothing_here', payer: 'owner' }; }, /the amount `nothing_here` reads nothing/],
        ['an amount that is not currency', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with = { service: 'cobros', amount: 'note', payer: 'owner' }; }, /is of type `string`, and it must be a `currency` field/],
        ['a literal amount', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with = { service: 'cobros', amount: '9.99', payer: 'owner' }; }, /a field of the record/],
        ['lines from a field that is not a reference[]', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.lines.from = 'delivery_fee'; }, /lines come from a `reference\[\]` field/],
        ['lines from a reverse reference that points at another entity', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.lines.from = 'order_items@product'; }, /`order_items@product` must name a `reference` field of `order_items` that points at `orders`/],
        ['lines from a reverse reference naming no field', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.lines.from = 'order_items@nothing'; }, /and there is none/],
        ['a line quantity that is not a number', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.lines.quantity = 'product'; }, /a line's quantity `product` is of type `reference`/],
        // Refusal 3: the service runs the mode, and the payer is the owner or a declared role.
        ['a charge on a service not used for one-time', (d): void => { (d.payments as Doc).services[0].modes = ['recurring']; }, /service `cobros` is not used for `one_time`/],
        ['a service nobody declared', (d): void => { transition(d, 'orders', 'paid', 'refunding').opens.with.service = 'nope'; }, /`nope` is no service of `payments.services\[\]`/],
        ['a payer that is an undeclared role', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.payer = 'accountant'; }, /the payer is the record's `owner` or a declared role/],
        ['a payer written as an address', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.payer = 'buyer@example.com'; }, /./],
        // Refusal 4: a refund is a person's act.
        ['a refund no check asks a person to confirm', (d): void => { const orders = (d.entities as Doc[]).find((x) => x.name === 'orders') as Doc; orders.checks = (orders.checks as Doc[]).filter((c) => c !== checkOn(d, 'paid', 'refunding')); }, /needs a person to confirm it/],
        // Refusal 5: a result the operation does not report, or a state no `payments` transition reaches.
        ['a one-time checkout naming a subscription result', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.renewed = { to: 'paid' }; }, /Unrecognized key: "renewed"/],
        ['an outcome leading to a state the field does not declare', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.expired = { to: 'nowhere' }; }, /nowhere/],
        // Refusal 7: a set reads the record, the payment, or a constant.
        ['a set reading something else', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'note', from: 'model.plan' }] }; }, /a set reads only the record or the payment/],
        ['a set reading a payment field that does not exist', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'note', from: 'payment.card_number' }] }; }, /the payment carries no `card_number`/],
        ['a set writing a field the record lacks', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'tier', from: 'note' }] }; }, /`orders` has no field `tier` to set/],
        // Refusal 8: a partial refund's amount is a `currency` field or a record's lines.
        ['a partial refund from a non-currency field', (d): void => { transition(d, 'orders', 'paid', 'refunding').opens.with.amount = { kind: 'from', from: 'note' }; }, /a partial refund's amount `note` is of type `string`/],
        // The shape of each operation.
        ['an operation no capability installs', (d): void => { transition(d, 'orders', 'paid', 'refunding').opens.operation = 'payments.nonsense'; }, /./],
        ['a checkout with both lines and amount', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.amount = 'delivery_fee'; }, /exactly one of `lines` and `amount`/],
        ['a field set twice', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'note', value: 'a' }, { field: 'note', value: null }] }; }, /the field 'note' is set twice/],
        ['an old key on the transition', (d): void => { transition(d, 'orders', 'paid', 'refunding').refund = { service: 'cobros', amount: { kind: 'full' }, outcomes: { refunded: { to: 'refunded' }, failed: { to: 'paid' } } }; }, /Unrecognized key: "refund"/],
        ['a removed key of a checkout', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.with.extra_lines = [{ name: 'shipping', unit_amount: 'delivery_fee' }]; }, /./],
        // A refund's results are the ledger's words for where it leaves the charge, and it says where each leads.
        ['a refund naming `succeeded`, which is no result of a refund', (d): void => { transition(d, 'orders', 'paid', 'refunding').opens.outcomes.succeeded = { to: 'refunded' }; }, /Unrecognized key: "succeeded"/],
        ['a partial refund saying nothing of `partially_refunded`', (d): void => { delete transition(d, 'orders', 'paid', 'refunding').opens.outcomes.partially_refunded; }, /says where each result of `payments.refund` leads, and it says nothing of 'partially_refunded'/],
        ['a refund saying nothing of `failed`', (d): void => { delete transition(d, 'orders', 'paid', 'refunding').opens.outcomes.failed; }, /it says nothing of 'failed'/],
        ['a full refund naming `partially_refunded`, which it can never be', (d): void => { transition(d, 'orders', 'paid', 'refunding').opens.with.amount = { kind: 'full' }; }, /'partially_refunded' is no result of `payments.refund` with these arguments, which reports refunded, failed/],
        ['a full refund saying nothing of `refunded`', (d): void => { const r = transition(d, 'orders', 'paid', 'refunding').opens; r.with.amount = { kind: 'full' }; r.outcomes = { failed: { to: 'paid' } }; }, /it says nothing of 'refunded'/],
        // A set copies a stored field: the outcome's write pins its row's version, never a computed field's sources.
        ['a set copying a computed field', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'note', from: 'shouted_note' }] }; }, /`shouted_note` is a computed field of `orders`, and a set copies only a stored field/],
        // Nor one the charge was read from, through a computed field too: the record can change it before the provider answers.
        ['a set copying what the charged total is computed from', (d): void => {
            fieldNamed(d, 'total_amount').compute.expression = 'items.sum(subtotal) + delivery_fee';
            const opens = transition(d, 'orders', 'cart', 'awaiting_payment').opens;
            delete opens.with.lines;
            opens.with.amount = 'total_amount';
            opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'refund_amount', from: 'delivery_fee' }] };
        }, /`delivery_fee` is what the checkout is read from, .* copy what was charged, `payment.amount`/],
        ['a set copying the lines the charge was read from', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'note', from: 'items' }] }; }, /`items` is what the checkout is read from/],
        ['a set that writes the state itself', (d): void => { transition(d, 'orders', 'cart', 'awaiting_payment').opens.outcomes.succeeded = { to: 'paid', set: [{ field: 'status', value: 'paid' }] }; }, /`status` is the state the outcome moves by its transition/],
    ])('refuses %s', (_label, edit, expected) => {
        const messages = messagesOf(edit);
        expect(messages.length).toBeGreaterThan(0);
        expect(messages.join('\n')).toMatch(expected);
    });
});

describe('opensOf: the one operation a transition opens', () => {
    it('answers the block with the kind of its operation, and nothing for a transition that opens none', () => {
        const opens = { operation: 'payments.refund', with: { service: 'cobros', amount: { kind: 'full' } }, outcomes: { refunded: { to: 'refunded' } } };
        expect(opensOf({ opens })).toEqual({ operation: 'payments.refund', key: 'refund', block: { service: 'cobros', amount: { kind: 'full' }, outcomes: { refunded: { to: 'refunded' } } } });
        expect(opensOf({})).toBeUndefined();
    });
});
