# incident_response

An assistant for production incident handling. It records incidents with a severity and walks each one through a fixed life cycle: detected, triaged, diagnosing, resolving, and then resolved, escalated or failed. The model only proposes; the state machine, the field-level grants and a held approval on the execution step decide what actually happens. Diagnosis (`root_cause`, `confidence`), the chosen remediation and its result are stored as plain fields on the incident.

People work an incident through its life cycle one step at a time with the named actions `triage_incident`, `diagnose_incident`, `select_resolution`, `execute_resolution` and `escalate_incident`; a plain update of a record that states a status is refused (`action_required`), because the transitions are governed by those actions.

## Roles

| Role | May do on incidents | Other |
| --- | --- | --- |
| `sre`, `oncall` | read, list; update `root_cause`, `confidence`, `selected_action`, `execution_result`, `escalation_reason`, and move `status` along the six transitions of the life cycle; `approve` (all transitions, all checks) | read and list users; use both LLM services |
| `system` | create, read, list, update (all fields). Held by no sample person: it is the identity of an automated watcher | none |
| `admin` | create, read, list, delete; update the same fields as `sre`, but moves no status; `approve` | full control of users; use the LLM services in contract and runtime scope |
| `owner` | no access to incidents | read and list users; update only `full_name`, `email`, `team` |

Only `create_incident` is exposed to the model as a tool; it writes `title` and `severity`. `status` defaults to `detected`.

## What is refused or waits

- **Transitions are ordered.** The only legal moves are `detected->triaged->diagnosing->resolving`, then `resolving->resolved`, `resolving->escalated` or `resolving->failed`. Skipping a step is refused (`Transition from 'detected' to 'resolved' is not defined. Valid targets: triaged`). Each transition declares the fields it writes (for example `diagnose_incident` writes `root_cause` and `confidence`).
- **Carrying out a resolution is confirmed.** Two checks on `update` of an incident whose stored status is `resolving`:
  - `confirm_resolution_execution`: when a person is present and is not `system`, that same person must confirm (`approved_by: actor`): the write answers `409 confirmation_required` and goes through when repeated with the token.
  - `sign_resolution_execution`: when nobody is present (a headless run), the write is held for a different person to approve (`approved_by: others`). Only `sre`, `oncall` and `admin` hold `approve`.

  The check keys on the stored status because it must cover every way of writing an incident that is `resolving`.
- **Bounded values.** `confidence` must be between 0 and 1; `severity` and `status` are enums.
- **Scope of the assistant.** The topic gate (embedding similarity) declines off-topic requests. At most 5 actions may be chained per turn.
- **Model failover.** Turns start on `primary` (Anthropic) and fall to `backup` (Gemini) on an outage or a missing credential. The embedding service needs a Gemini credential; without one the gate degrades open.
- The persona instructions (conservative, escalate when unsure) are text handed to the model, not enforcement. Everything above is enforced by the platform.

## What is simulated

- No monitoring, paging or remediation tool is declared. "Carrying out" a resolution means writing `execution_result` text; nothing is restarted or scaled.
- The sample data (`incident_response.sample.json`) is fictional: three sample engineers (two `sre`, one `oncall`) and seven incidents, one at each point of the life cycle (detected, triaged, diagnosing, resolving, resolved, escalated, failed). The template has nothing to set up, so it has no setup file.
- The `system` role is assigned to no sample person.

## What it does not do

- Nothing watches the incidents: no timer pages anyone when an incident sits in a state, and no severity sets a deadline.
- A different person's approval of a headless run (`sign_resolution_execution`) needs an identity with nobody present, such as an automated watcher; this template does not ship one.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`incident_response.i18n.en.yaml`, `incident_response.i18n.es.yaml`) with it:

```sh
zarel contract spec diff incident_response.yaml --replaces all
zarel contract spec apply incident_response.yaml --replaces all
zarel runtime imports snapshot incident_response.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. This template has nothing to set up. Whoever uses the template decides who receives what: a customer's agent gets the contract alone, with no records, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
