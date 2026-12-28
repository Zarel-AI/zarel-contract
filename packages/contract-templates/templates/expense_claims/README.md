# expense_claims

Staff claim back what they spent for work: they open a claim, add each expense to it and submit it; their own manager approves it, finance too above a limit it sets, and finance records the payment. One receipt is claimed once in the whole company, and nobody approves or pays their own claim. It is an **example**, not a solution to run as it is: the cycle closes with people and records alone, but the payment itself is made elsewhere, and the limits, the categories and the zone are assumptions to set. The request it answers is in [request.md](request.md).

## Roles

| Role | May do |
| --- | --- |
| `employee` (auto-assigned) | Open a claim for themself, add, correct and remove its expenses while it is a draft or was returned, submit it, take it back while nobody has decided, and discard it once it is empty. Read their own claims and expenses, the categories and the policy. Use the assistant. |
| `manager` | Read the claims of the people whose record names them as `manager`, and approve them, send them to finance, return them or reject them. Another team's claims do not exist for them. |
| `finance` | Read every claim; approve, return or reject the ones above the limit; record a payment; decide whether an old expense is still accepted; set the policy and the categories. |

A person holds `employee` beside `manager` or `finance`: their job never lets them decide their own claim. `admin` is the platform's role for the tenant's owner; the person who owns a tenant born from this template works it as `finance`. The admin sets each person's `manager`.

## What is refused or waits

- **Your own claim**: approving, sending on or paying a claim of one's own is refused, whatever roles the person holds.
- **The level follows the total**: a manager cannot approve alone above `expense_policy.approval_limit`, and a claim within it does not go to finance. With no policy recorded, finance is needed.
- **A receipt claimed twice**: the receipt number and its day are unique across every claim, also when two people send it at the same moment.
- **An expense that breaks the policy**: above its category's limit, in a retired category, dated in the future, or with no receipt number from the amount that needs one.
- **An old expense waits**: one older than `expense_policy.max_age_days` is held (`409 pending_person_decision`) until somebody in finance, other than the claimant, accepts it. Until then it is not in the claim. A change of its day, amount, category, merchant or receipt waits for finance again.
- **A submitted claim does not move**: its expenses and its purpose change only while it is a draft or was returned.
- **A claim with nothing in it, or from a person with no manager**, is not submitted.
- **A return or a rejection with no reason**, or with the very words an earlier return left.
- **A payment with no reference or day**, dated in the future, or with a reference another claim holds. Once paid, neither changes.

## What is simulated

- **The payment.** It is made in your bank or payroll and recorded here. An approved claim is announced as the `claim.approved` event, for whatever pays to react to.
- **The receipt.** It is stated by its number; no image is stored or read.
- **The setup** (`expense_claims.data.json`) is what the agent needs to work: the expense policy and the five categories. Its rows name no owner and no invented person: whoever imports them owns them.
- **The sample data** (`expense_claims.sample.json`) is fictional: six people and seven claims, one at each point of the cycle, standing on the categories of the setup.
- The LLM and embedding services need a credential for their providers.

## What it does not do

- Pay anybody, or say that a payment arrived.
- Claims in several currencies, mileage or a daily allowance: an expense is one amount in US dollars.
- Approve for an absent manager: change the person's `manager`, and the claim is the new one's.
- Tell two merchants' receipts apart when they share the number and the day: the second is refused, and is claimed with a number that names its merchant.
- Remind a manager of a claim that waits.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`expense_claims.i18n.en.yaml`, `expense_claims.i18n.es.yaml`) with it:

```sh
zarel contract spec diff expense_claims.yaml --replaces all
zarel contract spec apply expense_claims.yaml --replaces all
zarel runtime imports snapshot expense_claims.data.json --mode restore   # the setup
zarel runtime imports snapshot expense_claims.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `finance`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Set your zone, your categories, the approval limit and your currency. Keep `roles`, `authorization`, the labels and the data in step; validate again.
