# @zarel-ai/contract-templates

Zarel contract templates: complete contracts, each with its labels (English and Spanish), its setup, its sample data and the request it answers, ready to
publish into a tenant and to start your own from. Each template says what it does, who may do what, what is refused or waits for a person's
approval, and what is simulated.

Every template is held to the same standard: it validates offline with its labels, the way a publish judges it
(`tests/every-template-validates-the-way-a-publish-judges-it.test.ts`), and it was published into a fresh tenant with its setup and then its sample data imported.

## The templates

| Template | Kind | What it is | The owner is given | Engine |
|---|---|---|---|---|
| [`food_delivery`](templates/food_delivery) | solution | A restaurant takes delivery orders through an assistant, charged on a hosted checkout page; the manager runs the kitchen and refunds, a driver delivers. Comes with an example change: a large order waits for the manager's signature. | `restaurant_manager`, `driver` | >=0.4.0 |
| [`investment_account`](templates/investment_account) | solution | An investor's account, from the investments they hold to the money in their bank: stop-loss orders, which wait for two people of the back office past an asset's review threshold, a sale now, and withdrawals never above the cash available. The broker is simulated. Comes with an example change: an active order changed past the threshold goes back to review. | `back_office` | >=0.4.0 |
| [`purchase_orders`](templates/purchase_orders) | template | A company's purchasing: staff ask, a manager approves (finance too above a limit it sets, never the person who asked), purchasing orders from a registered supplier, the warehouse receives in full or in parts, and the order is closed, rejected or cancelled with its reason. The order is announced as an event, not sent. | `manager`, `finance`, `purchasing`, `warehouse` | >=0.4.0 |
| [`appointments`](templates/appointments) | template | A studio with several professionals: a customer books, moves or cancels their own appointment, a professional is never booked twice at one time, a late change waits for reception, and attendance and no-shows are recorded. | `reception` | >=0.5.0 |
| [`rental_management`](templates/rental_management) | template | A property manager, owners and renters: leases, monthly rent charged and paid, maintenance requests whose estimate above a limit waits for the property's owner, and the deposit settled at the end of the lease. | `staff`, `manager` | >=0.5.0 |
| [`quotes`](templates/quotes) | template | A services business prices jobs: sales sends a quote from the price list, a large discount waits for another manager, and the customer accepts the exact total and pays it on a hosted checkout page. | `sales`, `sales_manager` | >=0.5.0 |
| [`event_registration`](templates/event_registration) | template | Events with limited places, free or paid: the last place is never taken twice, a full event keeps a waiting list, a late refund waits for an organizer, and the door checks people in. | `organizer`, `door` | >=0.5.0 |
| [`expense_claims`](templates/expense_claims) | template | Staff claim back what they spent: their own manager approves, finance too above a limit it sets, one receipt is claimed once, and finance records the payment. | `finance` | >=0.5.0 |
| [`leave_requests`](templates/leave_requests) | template | Days off: a yearly balance that two requests never overspend, holidays per office, the person's own manager decides, and short notice waits for human resources. | `hr` | >=0.5.0 |
| [`fintech_credit`](templates/fintech_credit) | template | A bank's credit-limit requests: an automatic path from a policy record, an analyst for the band between, and a risk officer who commits what is outside it. | `credit_analyst`, `risk_officer` | >=0.4.0 |
| [`health_claims`](templates/health_claims) | template | Health claims where the assistant never gives clinical advice, the claimant is bound to the signed-in person, the approved amount is bound to what was billed, and people approve and pay. | `adjuster`, `claims_manager` | >=0.4.0 |
| [`incident_response`](templates/incident_response) | template | Production incidents that engineers walk through a fixed life cycle, with a held approval on the execution step. | `sre`, `oncall` | >=0.4.0 |
| [`shared_budget`](templates/shared_budget) | template | Several agents draw on shared budgets; the ceiling is declared on the budget and checked at the write, and the approval threshold is a value finance changes. | `budget_owner` | >=0.4.0 |
| [`support`](templates/support) | template | A classic support-ticket system. | `technician`, `support_lead` | >=0.4.0 |
| [`support_triage`](templates/support_triage) | template | A support desk where a flow does the first pass: it classifies, answers what it can and routes the rest to a team with a deadline. | `support_agent`, `fraud_specialist` | >=0.4.0 |

Every template is a complete use case, never one mechanism shown alone. *Kind* is `solution` for one meant to run as it is and `template` for one meant to start your own from. *The owner is given* are the roles the
person who owns a tenant born from the template works its records with. *Engine* is the engine version the template needs.

## Use one

The package ships `index.json`, which says what each template is and where each of its files is, so you never need to know the layout:

```js
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const indexFile = require.resolve('@zarel-ai/contract-templates/index.json');
const index = require(indexFile);
const template = index.templates.find((t) => t.name === 'food_delivery');

const read = (relative) => readFileSync(join(dirname(indexFile), relative), 'utf8');
const contract = read(template.files.contract);
const labels = Object.fromEntries(Object.entries(template.files.labels).map(([locale, file]) => [locale, read(file)]));
```

An entry of the index is:

```json
{
  "name": "food_delivery",
  "display_name": "Food delivery",
  "kind": "solution",
  "owner_roles": ["restaurant_manager", "driver"],
  "engine": ">=0.4.0",
  "files": {
    "readme": "templates/food_delivery/README.md",
    "request": "templates/food_delivery/request.md",
    "contract": "templates/food_delivery/food_delivery.yaml",
    "labels": { "en": "…/food_delivery.i18n.en.yaml", "es": "…/food_delivery.i18n.es.yaml" },
    "data": "templates/food_delivery/food_delivery.data.json",
    "sample_data": "templates/food_delivery/food_delivery.sample.json",
    "example_change": { "contract": "…", "labels": { "en": "…", "es": "…" } }
  }
}
```

`example_change` is present only for a template that has one: a second version of the contract, with its labels, that you publish over the first to see a change made.

A template's data is two files, which say two different things:

- **The setup** (`files.data`) is what the agent needs to work: policy, limits, hours, categories, catalogue. It names no invented person and holds no activity; its rows name no owner: whoever imports them owns them. A template with nothing to set up has **no `data` key** in the index, and no file.
- **The sample** (`files.sample_data`) is invented people and their activity (a claim, a request, an order, a ticket, a booking), standing on the setup by the ids it names. Every template has one.

The engine copies a contract and imports data by the ordinary grants, with no exception for either. Whoever uses a template decides who receives what: a customer's agent gets the contract and the setup, and only a demo gets the sample.

To try a template, publish `files.contract` with its labels into a tenant, import `files.data` when there is one, and then `files.sample_data` as an owner holding the roles of the sample's people (each template's README gives the commands). To start your own,
copy its directory, rename what is the template's business to yours, and keep the labels beside the contract under the same base name.

## Add a template

A template is a directory under `templates/` and one entry in `templates.json`:

```
templates/<name>/
  README.md            the same sections in every template: Roles, What is refused or waits, What is simulated,
                       What it does not do, Validate and publish, Start from it
  request.md           the request, in a business person's words, that the contract answers
  <name>.yaml          the contract
  <name>.i18n.en.yaml  its labels, one file per locale (en, es)
  <name>.i18n.es.yaml
  <name>.data.json     the setup (policy, limits, hours, categories, catalogue), imported as a restore; none when
                       there is nothing to set up, and then the index has no `data`
  <name>.sample.json   the sample (invented people and their activity), imported as a restore after the setup
  second-version/      optional: the example change (<name>.yaml and its labels)
```

`npm run build` writes `dist/`, and fails when `templates.json` and the directories disagree, or a template lacks a file.

## Build and test

```bash
npm install
npm test        # every template validates offline with its labels, the way a publish judges it
npm run build   # dist/index.json and dist/templates/
```

## License

MIT © 2026 Nicolas Moreno. See [LICENSE](LICENSE).
