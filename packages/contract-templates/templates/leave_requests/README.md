# leave_requests

Staff ask for days off and their own manager decides. The days come out of a yearly balance from the moment they are asked, so two requests never spend the same days; weekends and the holidays of the person's own office are not counted, and the same person is never away twice at once. It is an **example**, not a solution to run as it is: the cycle closes with people, records and the clock, but the leave types, the days per year, the holidays and the zone are assumptions to set, not anybody's labour law. The request it answers is in [request.md](request.md).

## Roles

| Role | May do |
| --- | --- |
| `employee` (auto-assigned) | Ask for their own days off, cancel a request before it starts, state a document's reference while it waits. Read their own requests and balances, the leave types, the calendars and their holidays. Use the assistant. |
| `manager` | Read the requests and balances of the people whose record names them as `manager`, and approve or reject them. |
| `hr` | Read everything; set the balances, the leave types, the calendars and holidays, and each person's manager and calendar; accept or refuse a request asked with short notice; read how the nightly schedule ran. |

`leave_clock` is held by nobody: the platform's clock acts as it. `admin` is the platform's role for the tenant's owner; the person who owns a tenant born from this template works it as `hr`.

## How the days are counted

The assistant proposes a number of days and the contract holds it to the calendar: it must equal the Mondays to Fridays of the range less the holidays of the person's calendar in it, or the request is refused. A request spans one year, because each year has its own balance; days across New Year are asked as two.

Every night the clock marks as `taken` the approved requests whose last day passed, and as `lapsed` the ones nobody decided, whose days go back to the balance. A night the platform was down for is made up by the next one.

## What is refused or waits

- **More days than are left** in that year's balance, also when two requests are sent at the same moment: one stands.
- **Days that overlap** another request of the same person that is waiting, approved or taken.
- **A number of days that is not the working days of the range**, another year's or another person's balance, or another office's calendar.
- **Short notice waits**: a request asked with less notice than its type's `notice_days` is held (`409 pending_person_decision`) until somebody in human resources, other than the person who asks, accepts it. It exists only then, and the manager still decides it.
- **One's own request**: nobody approves theirs.
- **A leave type that needs a document** is not approved until its reference is stated.
- **A rejection with no reason.**
- **Cancelling once it started.**
- **Fewer days granted than were already asked or taken.**

## What is simulated

- **The document.** Only its reference is stated; no file and no medical detail is kept.
- **The setup** (`leave_requests.data.json`) is what the agent needs to work: two work calendars with their holidays, and the four leave types. Its rows name no owner and no invented person: whoever imports them owns them.
- **The sample data** (`leave_requests.sample.json`) is fictional: six people, two years of balances and seven requests, standing on the calendars and the leave types of the setup.
- The LLM and embedding services need a credential for their providers.

## What it does not do

- Half days or hours, or a working week other than Monday to Friday.
- Grant each year's days, or carry over what was left: human resources creates each balance.
- Say who else of the team is away: a manager reads the requests, and nothing refuses two people at once.
- Give back a day of an approved request when a holiday is added later: cancel it and ask again.
- Tell payroll or a calendar.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`leave_requests.i18n.en.yaml`, `leave_requests.i18n.es.yaml`) with it:

```sh
zarel contract spec diff leave_requests.yaml --replaces all
zarel contract spec apply leave_requests.yaml --replaces all
zarel runtime imports snapshot leave_requests.data.json --mode restore   # the setup
zarel runtime imports snapshot leave_requests.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `hr`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Set your zone, your calendars and holidays, your leave types and the days each person has. Keep `roles`, `authorization`, the labels and the data in step; validate again.
