# event_registration

People register for events with a limited number of places: a free place is taken at once, a paid one when its payment goes through, and no more places are taken than there are, also when two people take the last one at the same moment. A full event keeps a waiting list, the door checks people in, and a cancelled event is not settled while anybody is owed their money. It is an **example**, not a solution to run as it is: it needs your own payment provider account, and the zone and the notice periods are assumptions to set. The request it answers is in [request.md](request.md).

## Roles

| Role | May do |
| --- | --- |
| `attendee` (auto-assigned) | Read the events once they were opened, and how many places are left; register themself, take a free place, pay for a paid one, cancel, and ask for their money back. Read their own registrations only. Use the assistant. |
| `organizer` | Create, open, close, cancel, settle and finish events; read every registration; cancel or refund one; sign the late refunds somebody else asked for; read how the clock ran. |
| `door` | Read who registered for an event and the state of each registration, never what they paid, and check people in. |

`event_clock` is held by nobody: the platform's clock acts as it. `admin` is the platform's role for the tenant's owner; the person who owns a tenant born from this template works it as `organizer` and `door`.

## How a place is taken

A registration is born `requested` and holds no place: that is also the waiting list. A place is taken when a free registration is confirmed or when a paid one opens its payment, and it is held while the payment is open (35 minutes). A payment that fails or expires gives it back. When a place is freed, the first person on the list to take it gets it; nobody is moved up by itself.

The night after the event, before dawn, the clock releases whoever was still waiting, a payment abandoned at the last minute among them, and records as `no_show` whoever held a place and was not checked in. The event can be finished then.

## What is refused or waits

- **A place when none is left**: judged inside the write, so of two people who take the last one at the same moment one is refused.
- **A second registration** of one person for one event, unless the first was cancelled or refunded.
- **A paid place without paying**, and a payment for a free one.
- **A late refund waits**: asked less than `refund_days` before the event, it is held (`409 pending_person_decision`) until an organizer other than whoever asked signs it, and the place stands as it was. Earlier, or when the event was cancelled, whoever asks confirms it and is refunded without asking anybody. Once the event started there is none.
- **A change of the day, the price or the refund period** once the event was opened, and a capacity below the places taken.
- **Cancelling an event with no reason**, and settling a cancelled one while somebody still has a place in it or money in it.
- **Checking in** more than 12 hours before the start, or for a cancelled event.
- **Another person's registration** answers 404.

## What is simulated

- **The payment**, until you connect your own account of the provider to the `tickets` service. The checkout page is the provider's, so no card detail reaches the contract.
- **The sample data** (`event_registration.sample.json`) is fictional: six people, four events and six registrations, all of them for free places, because only a payment's result makes one paid. The template has nothing to set up, so it has no setup file.
- The LLM and embedding services need a credential for their providers.

## What it does not do

- Refund everybody by itself when an event is cancelled: an organizer, or each person, asks for each refund, and the event is not settled until none is left.
- Tell the waiting list that a place was freed: people ask, or you add a message rule on a channel of yours.
- Numbered seats, several places in one registration, discounts or a part refund.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`event_registration.i18n.en.yaml`, `event_registration.i18n.es.yaml`) with it:

```sh
zarel contract spec diff event_registration.yaml --replaces all
zarel contract spec apply event_registration.yaml --replaces all
zarel runtime imports snapshot event_registration.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. This template has nothing to set up. Whoever uses the template decides who receives what: a customer's agent gets the contract alone, with no records, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Set your zone, your currency, the refund period and your payment provider. Keep `roles`, `authorization`, the labels and the data in step; validate again.
