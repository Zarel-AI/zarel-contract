# support_triage

A support desk of a payments company where the assistant does the first pass. A customer describes an issue; a conversational flow
(`support_triage_flow`) validates the message, has the model classify it (category, severity, confidence), applies a deterministic rule table,
drafts an answer when a rule allows one, and creates the ticket. Creating a ticket fires `triage_new_ticket`, which starts a second, headless
flow (`ticket_triage_flow`) that judges the stored ticket by the same rule table: it resolves what the assistant answered, and leaves the rest
`triaged`, assigned to a team with a deadline, for a person to start. A ticket nobody starts before its deadline escalates by itself.

Compare `support`: that one is a plain ticket list with no flows or routing.

## Roles

| Role | May do |
| --- | --- |
| `customer` (assigned to everyone who signs in) | Open a ticket through the conversation; trigger, resume and inspect `support_triage_flow`. Read and list **their own** tickets, only: the message, category, status, the answer, the notes and the deadline in minutes. Never severity, confidence, routing, priority, team or reason. |
| `system` | Read tickets; write triage fields and the automatic transitions. |
| `ticket_triager` (assumable) | The identity `triage_new_ticket` runs as, and the one the clock takes the deadline's escalation as: read tickets, write the triage fields, transitions up to `resolved` and `triaged->escalated`. Nothing else. |
| `support_agent` | Read and list tickets and people; start a triaged ticket, take an escalated one, resolve and close; set `assigned_to` and `resolution_notes`. |
| `fraud_specialist` | Read and list tickets and people; start a triaged ticket, take an escalated one and resolve; **not close**. |
| `admin` | The tenant's owner role: full tickets and people, and the flow. |

`owner` appears in the grants without being a role of this contract: it is the scope "the rows the signed-in person owns", so it is how a
customer reads their own tickets and a person corrects their own name, email, phone and preferred channel.

## What is refused or waits

- **A ticket waits for a person.** What no rule resolves is left `triaged` with its team and a deadline: fraud to `fraud_team` in 15 minutes, a critical sign-in problem in 20 and a high or critical dispute in 60 to `tier2_support`, a high card issue in 60 and everything else to `tier1_support`. An agent starts it (`start_ticket`), or the deadline escalates it by itself (`escalate_ticket`), and an agent or the fraud team takes it from `escalated`.
- **Rules decide, not the model.** `evaluate_triage` is a rule engine over the category, the severity and whether the ticket holds an answer. Only a routine payment failure, a general question or an identity-check question, low-risk and **answered**, are resolved by the assistant. One a rule would resolve and nobody answered (the model failed, or the ticket was created directly) is routed like anything unknown: to tier 1, for a person.
- **A customer cannot touch a ticket's status**: `403 action_unauthorized`. Each transition is granted by name; a fraud specialist cannot close (`400 validation_error`, "Transition 'status' from 'resolved' to 'closed' is not permitted to this actor") and neither can `ticket_triager`.
- **A customer reads only their own tickets**, and never how they were rated: another's is `404 resource_not_found`.
- **A bare write is refused**: a ticket is opened and moved only through the named actions (`create_ticket`, `start_ticket`, `resolve_ticket`, `close_ticket`, …): `400 action_required`.
- **Low confidence or a failed classification** falls back to `general_inquiry`, confidence 0, which the rule table sends to a person.
- **Topic gate and treatment**: off-topic requests are declined; replies do not reveal severity or confidence and mask card and account numbers.

## What is simulated

- The classification and the draft answer are model outputs (`primary` Anthropic, `backup` Gemini); nothing verifies their correctness beyond the schema.
- The webhook rules (`ticket.created`, `ticket.escalated`, `ticket.resolved`, …) emit events; no receiver exists.
- The sample data (`support_triage.sample.json`) holds fictional people (three customers, two agents, a fraud specialist, an admin) and six tickets at different points: resolved and answered by the assistant, triaged and waiting for the fraud team, in progress, closed, escalated past its deadline, and resolved by a person. Emails are `example.com`. The template has nothing to set up, so it has no setup file.

## What it does not do

- **No approval step**: the contract declares no `approved_by` gate; people act on a ticket by taking a transition.
- **No assignment of a ticket to one person or team's members.** `assigned_to` names a team; any agent may start any triaged ticket, and any fraud specialist any ticket, not only a fraud case. A grant can be narrowed to the rows a boolean field of the record holds for (`when:`), but the people here carry no team to compare `assigned_to` with, so this template does not narrow it.
- **A customer's direct write is not narrower than the conversation's**: the customer's create grant covers the fields the conversation writes on their behalf (category, severity, confidence, answer), so a customer calling `create_ticket` themselves can state them. The triage still judges the stored ticket, but a ticket stated as answered is taken as answered.
- **No periodic review of tickets**: the deadline is a transition's own clock; nothing else runs on a schedule.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`support_triage.i18n.en.yaml`, `support_triage.i18n.es.yaml`) with it:

```sh
zarel contract spec diff support_triage.yaml --replaces all
zarel contract spec apply support_triage.yaml --replaces all
zarel runtime imports snapshot support_triage.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. This template has nothing to set up. Whoever uses the template decides who receives what: a customer's agent gets the contract alone, with no records, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
