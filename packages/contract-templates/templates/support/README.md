# support

A classic support desk. A client describes a problem and the assistant opens a ticket for it; a technician picks tickets up and moves them
along; a support lead manages tickets and people. A ticket carries a description, a status (`pending`, `assigned`, `completed`), an urgency
(`low`, `medium`, `high`) and a subject (`technical`, `billing`, `general`). There are no flows and no automation: every change is a plain
record write checked against the grants below.

Compare `support_triage`: that one has a flow that classifies, routes and escalates. `support` has no routing at all.

## Roles

| Role | May do |
| --- | --- |
| `client` (assigned to everyone who signs in) | Open a ticket with its description, urgency and subject. Read and list **their own** tickets (every field, status included) and nobody else's. Change nothing afterwards. |
| `technician` | Read and list every ticket and every person; update a ticket's `status` and nothing else. |
| `support_lead` | Create, read, update, delete and list tickets and people. |
| `admin` | The tenant's owner role: create, read, update, delete and list tickets; create, read, update and list people (not delete). |

Two more names appear in the grants without being roles of this contract: `owner` is not a person but a **scope**, "the rows the signed-in
person owns", so a client reading their own tickets and any person correcting their own name, email and phone are `owner` grants; `admin` is
declared by the platform for the tenant's owner.

## What is refused or waits

Nothing waits for an approval: the contract declares no approval step, no human-in-the-loop flow and no escalation. What is refused:

- **A client reading another's ticket**: `404 resource_not_found`. A client's list holds only their own.
- **A client changing a ticket after opening it**: `403 insufficient_permissions` (`permission denied (entity tickets; action update)`).
- **A status named when opening**: a client's create grant covers `description`, `priority` and `category` only, so the ticket starts `pending` whatever was sent.
- **A technician rewriting a description or an urgency**: `403 insufficient_permissions`, "the 'tickets:update' grant that authorizes this actor does not open field 'description'".
- **Field checks**: `description` is 10 to 2000 characters; `users.name` is unique and at least 3 characters; `email` is a valid, unique address; `phone` is a phone number.
- **Topic gate**: `treatment.topic_scope` (embedding similarity) declines off-topic requests and points back to ticket operations.

## What is simulated

- The sample data (`support.sample.json`) holds six fictional people (a lead, a technician and four clients) and four tickets standing at different points: two pending, one assigned, one completed. Names, emails (`example.com`) and phone numbers are invented. The template has nothing to set up, so it has no setup file.
- Nothing external is called. The only non-deterministic part is the assistant's wording, from `llm.services`: `primary` (Anthropic) and `backup` (Gemini), with failover on an outage. The topic gate also needs an embedding credential (`gemini-embedding-001`); without one it degrades open.

## What it does not do

- **No ordered life cycle.** `status` is a plain list of values, not a state machine: a technician may write any of the three over any other, and the order `pending`, `assigned`, `completed` is a convention. `support_triage` shows the state machine.
- **No assignment to a person.** A technician sees and takes any ticket; there is no "this one is yours".
- **No notice to the client** when a ticket changes; they find out by asking the assistant.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`support.i18n.en.yaml`, `support.i18n.es.yaml`) with it:

```sh
zarel contract spec diff support.yaml --replaces all
zarel contract spec apply support.yaml --replaces all
zarel runtime imports snapshot support.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. This template has nothing to set up. Whoever uses the template decides who receives what: a customer's agent gets the contract alone, with no records, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
