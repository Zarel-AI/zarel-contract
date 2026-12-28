# purchase_orders

A small company's purchasing, from the request to the goods on the shelf. Staff ask for a purchase by talking to an assistant; a manager approves it, and above an amount that finance sets, finance approves it too; purchasing orders it from a registered supplier; the warehouse records what arrives, in full or in parts; the order is closed. A request can be rejected, or cancelled, always with its reason, and no one approves their own request. `request.md` is the request this contract answers, in a business person's words.

It is an `example`, not a `solution`: every request reaches its close with people and records alone, but the order never reaches the supplier. The contract announces it as an event (`order.placed`) and nothing sends it, and nothing pays it; a company that runs it connects its own mail or purchasing system to that event.

## Roles

| Role | May do |
| --- | --- |
| `user` (assigned to everyone) | Create a purchase request (item, quantity, estimated amount, why); read and list their own; cancel their own before it is ordered, with a reason. Use the LLM services. |
| `manager` | Read and list every request; approve one within the limit, pass one above it to finance, or reject it with a reason. Read the limit. |
| `finance` | Approve or reject, with a reason, a request a manager passed on. Create and change the approval limit (the one record of `purchase_policy`). Read and list every request. |
| `purchasing` | Register suppliers, change their details and retire them. Place the order of an approved request with a registered supplier; cancel an order nothing has arrived for, or close it with what arrived, with a reason. |
| `warehouse` | Record each delivery against an order; close an order once everything ordered has arrived. |
| `admin` (the tenant's owner) | Read and list everything, and create every record once (what loading the sample data needs); it holds no transition, so it approves, orders and receives nothing. Manages `users`. |

## What is refused or waits

- **Approval by amount.** A request starts waiting for a manager. Within the approval limit (1,000 in the setup) the manager's approval is enough. Above it, the manager's step is to pass it to finance (`pending_finance`), and the request waits there until finance approves or rejects it; a manager approving it directly is refused (`manager_alone_only_under_limit`). The limit is the `approval_limit` of the single `purchase_policy` record, which only finance changes; if no limit is set, every request goes to finance.
- **Never by whoever asked.** The requester's name is bound to the person who created the request. A manager or finance who made a request cannot approve or pass it on (`no_self_approval_manager`, `no_self_approval_finance`); another manager does.
- **Reasons.** Rejecting, cancelling, or closing an order with what arrived is refused without a `decision_reason` (`a_reason_is_stated`); the requester reads it.
- **Registered suppliers only.** Placing an order needs a supplier that is registered and not retired (`order_needs_registered_supplier`); the supplier cannot change afterwards.
- **Receiving.** A delivery is recorded only against an order that is open and never takes the total received above the quantity ordered (`not_more_than_ordered`). The warehouse closes the order only when everything has arrived (`close_only_when_complete`); if the rest will never come, purchasing closes it with what arrived, only after a partial delivery (`close_short_needs_some_delivery`).
- **Cancelling.** The requester until it is ordered; purchasing after that only while nothing has arrived (`cancel_ordered_only_if_nothing_arrived`).
- **Visibility.** A requester reads only their own requests; managers, finance, purchasing and the warehouse read all of them.
- Nothing is held for a second person's signature beyond the two approval levels above: they are states a person moves a request through, not held requests.

## What is simulated

- **The order reaching the supplier.** Placing an order emits the `order.placed` event (a webhook effect); no email is sent. The sample suppliers' addresses are `example.com`.
- **Payment.** Invoices and payment are accounting's, elsewhere; the assistant says so when asked.
- **The setup** (`purchase_orders.data.json`) is what the agent needs to work: the approval limit. Its rows name no owner and no invented person: whoever imports them owns them.
- **The sample data** (`purchase_orders.sample.json`) is fictional: seven people (two requesters, two managers, finance, purchasing, warehouse), three suppliers (one retired) with their invented contacts, and nine requests at every point of the cycle (waiting for a manager, waiting for finance, approved, ordered with a partial delivery, ordered with none, closed, closed short, rejected, cancelled), standing on the approval limit of the setup.
- The LLM and embedding services need a credential for their providers.

## What it does not do

- **Email the supplier.** Declaring a channel on the `smtp` transport and a `message` effect to `supplier.email` validates offline, and a publish refuses it: *channel 'supplier-email' names transport 'smtp', which carries no conversation and no notification (it only delivers codes and notices to an address)*. So the order is announced as an event only.
- Pay or invoice a supplier, or hold a budget per department: any manager approves any request.
- Several items on one request, a currency, or a price per unit: a request is one item, a quantity and one estimated total.
- Close an order by itself when the last delivery arrives: the warehouse closes it.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`purchase_orders.i18n.en.yaml`, `purchase_orders.i18n.es.yaml`) with it:

```sh
zarel contract spec diff purchase_orders.yaml --replaces all
zarel contract spec apply purchase_orders.yaml --replaces all
zarel runtime imports snapshot purchase_orders.data.json --mode restore   # the setup
zarel runtime imports snapshot purchase_orders.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `manager`, `finance`, `purchasing`, `warehouse`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
