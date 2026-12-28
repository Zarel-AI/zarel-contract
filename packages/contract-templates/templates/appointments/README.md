# appointments

A studio with several professionals (hairdressers, massage therapists, a physiotherapist) takes its bookings through an assistant. A customer books, moves and
cancels their own appointment; one professional is never booked twice at the same time, also when two customers ask for the same slot at the same moment; a change
made too close to the appointment waits for reception, and reception records who attended and who did not show up. It is an **example**, not a solution to
run as it is: the booking cycle closes with people and records alone, the reminder needs the studio's own WhatsApp account (below), and the studio's zone and hours are assumptions to set. The request it answers is in [request.md](request.md).

## Roles

| Role | May do |
| --- | --- |
| `customer` (auto-assigned) | Read the services, the professionals' names, the opening hours and the studio policy; ask for a professional's free times; book an appointment for themself, move it, cancel it (a late move or cancellation waits for reception); read their own appointments and their own record (name, phone, language, how many times they did not show up). Use the assistant. |
| `professional` (assigned by reception to the person's account) | Read and list **their own** appointments only (those booked with the professional whose `user` is them) and record `attended` or `no_show` on them once they have started. Another professional's appointment answers 404 and is not in their list. |
| `reception` | Everything on services, professionals, opening hours and the studio policy; create and read every person's record; book for a customer who phones (the appointment is owned by that customer), move and cancel any appointment without waiting, record `attended` and `no_show`; accept or refuse the changes that wait for reception. |

`admin` is the platform's role for the tenant's owner; the person who owns a tenant born from this template works it as `reception`.

`notifier` is held by nobody: it is the role the reminder is sent as, and it can only use the WhatsApp channel.

## The reminder

The day before a booked appointment, the customer gets a WhatsApp message at the phone number of their own record, in the language that record declares, with the day and time on the studio's clock (the rule `remind_the_day_before`). A cancelled appointment gets none, one booked or moved to less than 24 hours from now gets none, and one moved further away is reminded again. A customer with no phone number gets none, and the message is recorded as undelivered.

To send it, the studio connects its own Meta app and WhatsApp number to the `whatsapp` channel, and Meta approves the text of the template `appointment-reminder`. Until then each reminder stays undelivered and nothing else changes. The channel only sends: to let customers book over WhatsApp too, grant `customer` the action `use` on `channels/whatsapp`.

## What is refused or waits

- **A taken time**: an appointment that overlaps another of the same professional, even by a few minutes, is refused with *"That time is taken, or it is outside the studio's opening hours."* The
  exclusion is the database's own, so two customers asking at the same moment cannot both stand: in ten rounds of two simultaneous bookings, exactly one stood each time.
- **Outside the hours**: before opening, after closing (the appointment must end by then) and on a day with no hours row (Sunday) get the same refusal.
- **In the past**: *"An appointment cannot be in the past."*
- **A duration that is not the service's**: a binding refuses the write (`binding_violation`, the value must equal the service's own).
- **Another customer's appointment, or booking for another customer**: neither exists for a customer. Another's appointment answers 404, and a reference to another's record is refused (*"Field 'customer' references '3' which does not exist in entity 'users'"*).
- **A late change waits**: a move (of the time, the professional or the service) or a cancellation made less than `studio_policy.change_notice_hours` (24) before the appointment is held
  (`409 pending_person_decision`, *"this write is held for a person's decision"*). The appointment stands as it was; reception sees the request among the approval requests it may decide and accepts it (the change is then made)
  or declines it (nothing changes). The person who asked cannot decide their own request. The request waits for reception for **8 hours** (`approval_timeout_seconds: 28800`, a working day): reception can accept or decline it at any point in that time, and past it nobody can decide it: the request leaves reception's pending decisions, and the appointment stands as it was. The person who asked finds the request in their own list of approval requests, waiting and then ended (carried out, declined, expired, or approved but not carried out with the reason), and is told when it ends; after an expiry they ask again. A change with a check that declares no deadline waits seven days.
  Reception's own changes never wait.
- **Attendance**: only reception records it, and only once the appointment has started (*"Attendance can only be recorded once the appointment has started."*). Attended, no-show and cancelled are final.
- The notice period is a value of the one `studio_policy` record, which reception edits.

## What is simulated

- **Payment** is made at the studio; the system charges nobody.
- **The setup** (`appointments.data.json`) is what the agent needs to work: the studio policy (the notice a change needs) and the five services. Its rows name no owner and no invented person: whoever imports them owns them.
- **Sample data** (`appointments.sample.json`) is fictional: five professionals with Monday-to-Saturday hours (9:00 to 18:00, Monday is 1 and Sunday is 7), the reception and four customers, with invented phone numbers; it stands on the services of the setup. It holds no appointments (below).
- The assistant needs a model credential for its services (`primary`, Anthropic; `backup`, Gemini) and, for its topic gate, an embedding credential.

## What it does not do

- **A professional's own agenda is read through one computed boolean.** `appointments.is_my_agenda` (`professional.user == actor`) is what the professional's `read` and `list` grants name in `when:`; `when:` is not only for transitions. The professional's account is `professionals.user`.
- **A service's professionals are a link entity.** `service_professionals` holds one row per pair, with `pair` (`service * 1000000 + professional`, a number: a lookup filter cannot compare two references, and `+` over two references adds them, so the number is how a pair is told apart). The check `service_is_given_by_the_professional` counts the pair's rows. `pair` is a stored computed value, which an import does not compute: the sample data states it, and a row reception creates gets it from the engine. Ids are assumed under a million.
- **An appointment is not bound to its customer as a data subject.** The customer is the tenant's `users` record, which is declared once at birth with no subject and cannot become one: `subject_field: customer` is refused (*"no entity declares data_subject"*), so erasing a person does not reach their appointments.
- **No appointments in the sample data.** A record born into a state machine cannot be created in a later state (`status: attended` on a create is refused: *"a create is born at its initial state 'booked'"*), and a data import that also writes the hours refuses its first appointment
  (*"The item was refused."*, no reason) while the same appointment is accepted in a second import. The walk books through the API instead.
- **Opening hours are rows per professional**, because the exclusion matches the hours to the booked professional; the studio's hours are the same for everyone, so reception keeps the same row five times. A time of day is written with seconds (`09:00:00`).
- **The time zone is an assumption**: `timezone: Europe/Madrid`, which the hours need to be declared at all. Set yours.
- **The reminder says when, not with whom.** A message reads only what the appointment stores, and the service's and the professional's names are computed when it is read.
- **The reminder is a WhatsApp message, not an SMS.** No transport the engine ships sends a text message over the phone network.
- **The assistant's confirmation** after a booking reads back the record's numbers more often than the service's and the professional's names, even though the record carries both names.
- The customer states the service's duration when booking (the exclusion reads a stored interval, and a stored value cannot read the service), and the binding refuses a wrong one.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`appointments.i18n.en.yaml`, `appointments.i18n.es.yaml`) with it:

```sh
zarel contract spec diff appointments.yaml --replaces all
zarel contract spec apply appointments.yaml --replaces all
zarel runtime imports snapshot appointments.data.json --mode restore   # the setup
zarel runtime imports snapshot appointments.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `reception`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
