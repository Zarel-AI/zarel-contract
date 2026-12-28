# shared_budget

Several agents raise purchase requests against the same budgets. Each agent may stay within any limit of its own while the requests together still overrun the budget, so the ceiling is declared once, on the budget, and checked at the write that creates a request, against everything already counted on that budget in the current month. Large requests additionally need a person who is not the requester to approve them, and what counts as large is a value the finance lead edits, not a literal in the contract.

## Roles

| Role | Budgets | Purchase requests | Approval policy | Users |
| --- | --- | --- | --- | --- |
| `requester` (auto-assigned) | read, list | create, read, list; as the maker (`owner`), update `status` through any transition of their own request | read | none |
| `budget_owner` | create, read, update, list | read, list; update `status` only through `pending->rejected`; `approve` the check `budget_owner_approves` only | read, update | create, read, update, list |
| `admin` | create, read, update, list | read, list | create, read, update | create, read, update, list |
| `owner` (each person's own rows) | none | read, list, and update `status` of the requests they made | none | read, list |

Both LLM services are usable by `requester` and `budget_owner`; `admin` may use them in contract and runtime scope.

## What is refused or waits

- **`within_the_budget`** (a `limit` check on create): the sum of `amount` over the requests of the same `budget`, excluding those whose status is `rejected`, counted in the calendar month (`UTC`), may not exceed `budget.amount`. A request counts from the moment it exists (it is born `pending`); only a rejection frees its share. It holds however many agents ask and whatever the model proposes, and two simultaneous requests are judged one after the other. The engine's words: `422 validation_violation: This request does not fit in its budget.`
- **`immutable` bindings** on `budget` and `amount`: after creation no update can move a request to another budget or change its amount.
- **`requested_by`** is bound to the authenticated actor, not to what the model says.
- **Whose request it is.** A requester approves or rejects only the requests they made (the grant is the `owner`'s); another's is refused (`403 insufficient_permissions … the record is not the actor's`). The finance lead may reject any pending request and approves none of their own, since they have no create grant on requests.
- **`budget_owner_approves`**: the transition `pending->approved` is held when `amount` is above `approval_policy.approval_threshold` (10,000 in the setup), and `approved_by: others` means someone other than the requester decides it. The maker's attempt answers `409 pending_person_decision: this write is held for a person's decision`; the finance lead sees it among the approval requests they may decide and approves it, after which the engine carries it out and the maker reads that it was. The maker cannot decide their own held request. With no policy record to read, every approval is held.
- **The threshold is a record**: the single `approval_policy` record, which the finance lead (and the admin) edits; a requester's attempt is refused (`403 insufficient_permissions: permission denied (entity approval_policy; action update)`). Changing it is a write, never a new publication.
- Declared validations: `amount` of budgets and requests must be greater than 0; `item` and budget `name` need at least 3 characters.
- Model failover (`claude-sonnet`, then `gemini-flash` on an outage or missing credential) and the topic gate need provider credentials; the persona text is advice to the model, not enforcement.

## What is simulated

- Nothing is purchased or paid; a request is a record with a status.
- **The setup** (`shared_budget.data.json`) is what the agent needs to work: the two budgets (Operations 50,000 and Marketing 20,000) and the approval policy (10,000). Its rows name no owner and no invented person: whoever imports them owns them.
- Sample data (`shared_budget.sample.json`) is fictional: one finance user and three agent users and five requests at different points: approved small, approved large, two pending (one small, one waiting for the finance lead) and one rejected, standing on the budgets of the setup. They count against the month the data is imported in.

## What it does not do

- The finance lead cannot approve a request through a plain status update: they decide a held one on the confirmations list.
- A request that is rejected cannot be reopened; it is made again.
- The ceiling is one amount per budget per calendar month; there is no per-agent allowance.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`shared_budget.i18n.en.yaml`, `shared_budget.i18n.es.yaml`) with it:

```sh
zarel contract spec diff shared_budget.yaml --replaces all
zarel contract spec apply shared_budget.yaml --replaces all
zarel runtime imports snapshot shared_budget.data.json --mode restore   # the setup
zarel runtime imports snapshot shared_budget.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `budget_owner`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
