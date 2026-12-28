# Fintech credit

A bank's assistant for credit limit increases. A customer asks for a new limit on one of their accounts through a conversation; a deterministic evaluation then decides, from a policy record and the account's score, whether the request is turned down, approved with no person, left for a credit analyst, or escalated to a risk officer, who alone commits the bank to an increase above the normal band. No model decides an outcome.

## Roles

| Role | May |
| --- | --- |
| `customer` (assigned automatically) | Create a limit request (its account, amount and justification, nothing else) and run the request flow. As owner: read their own accounts (holder, limit and balance, never the score or the risk tier) and their own requests (with the status, the decision date and whether it was within policy), and edit their own name and email. No transition. |
| `credit_analyst` | Read accounts, the policy and users; create and read requests; approve a request waiting in `policy_validated` only when it is within policy (`within_policy`); write `risk_assessment`. |
| `risk_officer` | Read accounts and requests; decide `hitl_required` to `approved` or `rejected` (writing `resolved_by`, `resolved_at`); update the single policy record; set a user's `credit_tier`; holds the `approve` grant over every transition and check. |
| `credit_evaluator` | Held by no person: the identity the evaluation runs as. It reads accounts, the policy and requests, and moves a request to `policy_validated`, `rejected`, `hitl_required` or (within policy) `approved`. |
| `system` | Reads requests and moves `requested` to `policy_validated` or `rejected`, `policy_validated` to `hitl_required` and `approved` to `executed`. |
| `admin` | Full access to accounts, policy and requests, create and update users. |

## What is refused or waits

- **The decision is a deterministic rule engine, first match wins.** `evaluate_credit_policy` reads the single `credit_policy` record (`approval_ratio` 1.25, `review_ceiling_ratio` 1.5, `auto_approve_score` 700, `minimum_score` 600 in the setup):
  1. a score under the minimum is **rejected at once**, whatever the amount;
  2. inside the band (the amount asked is at most `approval_ratio` times the limit) with a score of at least `auto_approve_score`: **approved with no person**;
  3. inside the band with a lower score that is still enough: **waits in `policy_validated` for a credit analyst**, who may approve it because it is within policy;
  4. above the band: **escalated to a risk officer**, as is any case no rule places or that cannot be evaluated (no score, another currency). It fails toward a person, never toward approval.
  Changing the policy is a record write by the risk officer, not a new publication.
- **Grants by band.** An analyst's approval carries `when: within_policy`, a computed field: amount at most the policy ratio times the account's limit and score at least the minimum. An escalated request can only be decided by a risk officer: an analyst who tries is refused (`Transition 'status' from 'hitl_required' to 'approved' is not permitted to this actor`).
- **A risk officer's decision on an escalated request** (`hitl_required` to `approved` or `rejected`) asks the acting person for an explicit confirmation (`approved_by: actor`), except for `admin`: the first call answers `409 confirmation_required`, the retry carries the token.
- **The customer's create grant covers the account, the amount and the justification only**: the status, the assessment and the decision are never theirs to write.
- **The amount** must be positive and at most 500,000 BRL; the requested amount is the new limit asked for, not the increase.
- **Creating a request** needs the customer to own at least one credit account. The flow validates the input (justification up to 500 characters) before it writes.
- **A customer sees decisions, not scores or thresholds**: their read of an account leaves out the score and the risk tier, their read of a request leaves out the assessment and who decided, and the assistant is told never to disclose scores or thresholds. `within_policy` is shown to them deliberately.
- **Topic gate and quotas**: off-topic requests are declined by embedding similarity; at most 5 chained actions per turn.

## What is simulated

- Nothing is actually disbursed: `executed` is a status a `system` step sets, and the contract holds no payment provider or core-banking call. It only emits webhooks (`credit_request.*`).
- **The setup** (`fintech_credit.data.json`) is what the agent needs to work: the credit policy, the one record every decision on a request reads by its name. Its rows name no owner and no invented person: whoever imports them owns them.
- The sample data (`fintech_credit.sample.json`) is fictional: seven sample users (two customers, two analysts, two risk officers and an admin), six accounts in BRL with scores and tiers and six requests, at every point of the cycle (executed, waiting for an analyst, waiting for a risk officer, approved by one, and two rejected). The document ids are placeholders.
- The LLM and embedding services need a credential for their providers.

## What it does not do

- `resolved_by` and `resolved_at` are written by the risk officer's own call: the language binds a field to the acting person when a record is created, not when a transition writes it, so the record shows who the officer said they were. The audit trail holds the real actor.
- Both rules that send a request above the band to a risk officer (up to `review_ceiling_ratio`, and above it) have the same outcome; the ceiling is a number the officers keep and the rules read, but no step treats the two differently.
- Nothing automates `approved` to `executed`: it is the step a core-banking integration would take.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`fintech_credit.i18n.en.yaml`, `fintech_credit.i18n.es.yaml`) with it:

```sh
zarel contract spec diff fintech_credit.yaml --replaces all
zarel contract spec apply fintech_credit.yaml --replaces all
zarel runtime imports snapshot fintech_credit.data.json --mode restore   # the setup
zarel runtime imports snapshot fintech_credit.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `credit_analyst`, `risk_officer`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
