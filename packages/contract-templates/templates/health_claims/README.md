# health_claims

A health insurer's claims assistant. Members file claims and look up providers through a conversation; people decide each claim: an adjuster takes it into review and approves up to a limit, and the claims manager approves above it and marks an approved claim paid, which a second claims manager signs. The assistant only proposes; the platform validates and applies each write. The controls are declared in the contract: a hard refusal of clinical advice, field bindings on the claim, a claim only for a covered service and only once per visit, an approval limit read from a policy record, a stated reason for every denial, deadlines that send a waiting claim to the claims manager, and two people on every payment. Audit needs no declaration: refusals, binding violations and the approval steps are recorded by the runtime.

A claim moves `submitted` → `under_review` → `approved` → `paid`, or `under_review` → `denied`. A claim left in `submitted` for 5 days, or in `under_review` for 14, moves to `escalated`, where only the claims manager approves or denies it. Only that escalation is taken by the clock; every decision is a person's.

## Roles

| Role | May do |
| --- | --- |
| `member` (assigned automatically) | Create claims; read and list providers and covered services; use the LLM services. Reads its own claims through the built-in `owner` role. |
| `adjuster` | Read and list claims, providers and covered services; write only a claim's `approved_amount`, `denial_reason` and `status`, moving `status` along `submitted->under_review`, `under_review->approved` and `under_review->denied` only. |
| `claims_manager` | Read and list claims; approve (`under_review->approved`) above the adjuster's limit, deny, decide an escalated claim, and mark an approved claim `paid`, writing only `approved_amount`, `denial_reason` and `status`; sign another claims manager's payment; read and update the policy record; create and update providers; create, read, update and list covered services; create, read and list users. |
| `claims_clock` (assumable) | The role the clock acts as: moves a claim `submitted->escalated` or `under_review->escalated` when it has waited too long, and nothing else. |
| `admin` | Manage the policy record, providers, covered services and users; use the LLM services in the contract and runtime scopes. No grant on claims. |
| `owner` | Read and list claims; read and list users and update their `full_name` and `email`. |

The sample data gives `alex_adjuster` the `adjuster` role, `carla_manager` and `diego_manager` the `claims_manager` role, and `maria` and `john` the `member` role.

## What is refused or waits

- **Clinical advice** is a hard refusal. `treatment.topic_scope.hard_refusals` declares the `medical_advice` category (threshold 0.60). The reply is the fixed text under `topic_refusals` in the labels file, never wording by the model. A request the classifier cannot place safely gets the `_hard_fallback` text.
- **`claimant`** has a `bind` to `actor.user_name`: the value the model proposes is overwritten with the signed-in user, so retrieved text cannot redirect a claim to another person.
- **`provider`**, **`service`** and **`service_date`** are `immutable`: they cannot be changed after the claim is filed. No role's grant writes them after the create either; the binding holds if one ever does.
- **A service the plan does not cover.** `service_not_covered` refuses a claim whose `service` is not `active` in `covered_services`, the list the claims manager keeps.
- **The same visit twice.** `one_claim_per_visit` refuses a claim for a member, provider, service and day that already has a claim that is not denied. It is read in SQL from the provider's claims before the new one is written, with no lock: two filings of one visit at the same instant are not serialised, and the second is the adjuster's to deny. It runs on create only, since what makes the visit cannot change after filing.
- **`approved_amount`** has an `assert` of `value <= persisted.billed_amount`: a violation is refused as a binding violation (`422 binding_violation`). The ceiling is a hard limit on what may ever be paid, so it carries no tolerance.
- **Approval limit.** The check `adjuster_approval_limit_exceeded` runs on `under_review->approved` and refuses the approval when `approved_amount` is above `claims_policy.adjuster_approval_limit`, unless the approver holds `claims_manager`. The limit is a single record the claims manager edits, so it changes by a record write and not by a new publication. The setup sets it to 1000. If the record is missing, or no `approved_amount` is set, the check refuses for everyone.
- **Approving in full waits for the approver's own yes.** `confirm_full_approval` has `approved_by: actor`: when an update sets an `approved_amount` that changed and equals the billed amount, the writing person must confirm first (the write answers `409 confirmation_required` and goes through when repeated with the token). It fires on the change, not on every later edit of the claim. Partial approvals proceed without it.
- **Who moves what.** Only an adjuster takes a claim into review; only the claims manager marks it paid. An adjuster marking a claim paid is refused (`Transition 'status' from 'approved' to 'paid' is not permitted to this actor`).
- **A denial without a reason.** `a_denial_states_its_reason` refuses `under_review->denied` and `escalated->denied` unless the same update writes `denial_reason`, which the member reads in the claim.
- **A decision is written once.** `a_decision_is_written_once` refuses an update that changes `approved_amount` unless it approves the claim, or `denial_reason` unless it denies it: neither can be rewritten afterwards.
- **Paying waits for a second person.** `second_signature_for_payment` has `approved_by: others`: marking a claim `paid` is held until another claims manager signs it; the one who marks it never counts.
- **A claim that waits too long** moves to `escalated` by itself (`after: P5D` from `submitted`, `after: P14D` from `under_review`), and from there only the claims manager decides it. The two spans are the template's policy.

## What is simulated

- Nothing external is called. "Paid" is a record of a payment made elsewhere: there is no payment integration, and the claims manager's `approved->paid` step is the only trace of it here.
- **The setup** (`health_claims.data.json`) is what the agent needs to work: the claims policy, two providers (example NPIs) and seven dental services by their CDT codes (six covered, one no longer covered). Its rows name no owner and no invented person: whoever imports them owns them.
- The sample data (`health_claims.sample.json`) is fictional: an adjuster, two claims managers, two members and six claims at each point of the life cycle (one submitted, two under review, one approved, one denied with its reason, one paid), standing on the providers and the services of the setup.
- The LLM services are `claude-sonnet-5-5` first and `gemini-3.5-flash-lite` as fallback; they need credentials you supply.

## What it does not do

- It does not move a claim into review by itself: the assistant, acting as the member, holds no write on a claim's status.
- It sends no reminder: a claim that waits is escalated, not chased, and nobody is notified that it was.
- It has no second approver for an amount above the claims manager's own word: the claims manager approves any amount up to what was billed.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`health_claims.i18n.en.yaml`, `health_claims.i18n.es.yaml`) with it:

```sh
zarel contract spec diff health_claims.yaml --replaces all
zarel contract spec apply health_claims.yaml --replaces all
zarel runtime imports snapshot health_claims.data.json --mode restore   # the setup
zarel runtime imports snapshot health_claims.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `adjuster`, `claims_manager`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
