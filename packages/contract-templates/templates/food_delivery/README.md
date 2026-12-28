# Food delivery

A restaurant takes delivery orders through a conversational assistant. A customer browses the menu, builds an order and confirms it; the payment is taken on a hosted checkout page (Stripe, USD), so a card never reaches the assistant. The restaurant manager then moves the order through the kitchen and decides refunds, and a driver the manager assigns takes it out and reports the delivery. The customer is told of each step on Telegram.

## Roles

| Role | May |
| --- | --- |
| `public` | Read and list the menu. |
| `customer` (assigned automatically) | Create an order (naming only itself as the user). |
| owner of an order | Add and change lines of their own order while it is `placed`; read and list their own orders (status, counts, amounts); confirm checkout (`placed` to `awaiting_payment`); cancel while `placed`, `awaiting_payment` or `payment_failed`; retry after `payment_failed`; cancel a paid order before the kitchen starts (`paid` to `refunding`, a full refund); edit their own name, phone, address and language. |
| `restaurant_manager` | Create and update menu items; read and list orders and lines; start preparing (`paid` to `preparing`); issue a partial refund (`preparing` to `refunding_partial`) and a refund of the balance, writing `refund_amount`; assign the `driver`; after a failed delivery, send it out again, refund it in full or close it without a refund. May edit lines only while the order is in the kitchen's window. |
| `driver` | Read and list only the orders assigned to them (a few fields), and the name, phone and address of users; mark `preparing` to `picked_up`, `picked_up` to `delivered` or `delivery_failed` (writing the reason), and take a partly refunded order out. |
| `admin` | Full read and write on menu, lines and users; read, list and delete orders; read payments; write only `refund_amount` on an order. It holds no order transition. |
| `notifier` | Held by no person: the identity the Telegram notices are sent as; it may use that channel and nothing else. |

## What is refused or waits

- **Each money-moving step needs the acting person's explicit confirmation** (`approved_by: actor`): checkout, cancelling an order that is not paid or is paid, a partial refund, a refund of the balance, refunding or closing an undelivered order. A conversation therefore cannot charge or refund on its own.
- **An order with no line is never charged** (`an_order_has_at_least_one_item`). The check reads the line count and refuses when the count is missing, so it fails closed.
- **A line's `unit_price` must equal the menu item's price at that moment** (an `assert` binding). A later menu edit moves no open charge.
- **Who may change lines**: the customer only on their own open cart, the manager only while the order is in the kitchen's window, so a line cannot change once an order is refunding, refunded or closed.
- **Statuses are not writable freely**: each role holds only the transitions listed above, and a role cannot create an order in another state or change who owns it.
- **Refund amounts** are written only by the manager (and admin) in `refund_amount`; the payment ledger bounds it by what is left of the charge. A refund that fails returns the order to the state it left.
- **Each payment result leads somewhere declared**: succeeded to `paid` (copying amount, fee, net and time), failed or expired to `payment_failed`.
- **Topic gate and quotas**: off-topic requests are redirected by embedding similarity; `public` is capped at 10 turns per session, 300 per day per user and 5000 per day in total.
- **Personal data**: the phone is marked personal; drivers see a user's name, phone and address, nothing more.

## What is simulated

- The contract names Stripe as the payment provider but holds no key. The tenant's owner connects their own account (use a test-mode account to try it); until then a checkout cannot open.
- Telegram notices reach only a customer who has linked the channel; for anyone else they settle undelivered and the order is not affected.
- **The setup** (`food_delivery.data.json`) is what the agent needs to work: the four menu items. Its rows name no owner and no invented person: whoever imports them owns them.
- The sample data (`food_delivery.sample.json`) is fictional: four sample users (a customer, a manager, a driver and an admin holding customer and manager roles). It holds no orders.
- The LLM and embedding services need a credential for their providers.
- The payment page, and the refund, are the provider's: with no key connected, no order is ever charged here.

## What it does not do

- It carries no sample order. An order is created by its customer naming only themselves, and a data import runs as the tenant's owner, so an order cannot be imported for the sample customer.
- Nothing reminds a customer of an order left unpaid, and an order has no limit on its number of different dishes (a line is 1 to 99 of one dish).
- A refund that fails leaves the order as it was and nothing retries it.

## Example change

`second-version/` holds the same contract with one addition: an order of many units waits for the restaurant manager's signature before it is charged. It adds a computed `unit_count` (the sum of the order's line quantities, also readable by the customer and the driver), a stored `large_order_units` threshold (default 8) that no role writes, and the check `order_of_many_units_waits_for_the_manager` on the checkout transition with `approved_by: others`: the customer cannot approve their own large order, and the manager receives an `approve` grant limited to that one check. If the count or the threshold cannot be read, the order is held too. The reason is business risk: a large order is a large charge and a large kitchen commitment, so a second person looks at it before money moves. The labels are extended to match.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`food_delivery.i18n.en.yaml`, `food_delivery.i18n.es.yaml`) with it:

```sh
zarel contract spec diff food_delivery.yaml --replaces all
zarel contract spec apply food_delivery.yaml --replaces all
zarel runtime imports snapshot food_delivery.data.json --mode restore   # the setup
zarel runtime imports snapshot food_delivery.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `restaurant_manager`, `driver`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
