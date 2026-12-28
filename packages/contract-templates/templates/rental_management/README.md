# rental_management

A property manager looks after homes for their owners. Staff keep properties, leases, rent, repairs and deposits; a renter sees their own lease and what they owe and reports problems; an owner sees how
each of their properties is doing and decides on repairs above a limit. The request it answers is in [`request.md`](request.md).

The cycle closes with people and records alone: a lease is charged every month and ends; a repair goes from the report to its closing, or to a refusal; the deposit is inspected, settled and returned. The kind is
still `example`, not `solution`, because what a real agency would need is left out (see *What it does not do*): a renewed lease is a new lease, and a payment is all or nothing.

"Renter" is the person who rents a home. The word "tenant" is not used: in Zarel it names the whole installation of a business, not a person who rents.

## Roles

| Role | May do |
| --- | --- |
| `renter` | Report a problem on their own lease. Reads, row by row, their own lease (what they owe, the deposit), the months of rent charged on it, their repair requests and the deductions from their deposit. Changes nothing else. |
| `property_owner` | Reads their own properties (rent received, owed and late, running lease, open repairs and estimates waiting for them), and, row by row, the leases, the rent months, the repair requests, the deposit deductions and the estimates of those properties. Approves or refuses an estimate above the limit, with a reason when refusing. Nothing of another owner's. |
| `staff` | The daily work: people, properties, leases, charging and recording rent, repair requests, estimates (going ahead when one is at or below the limit), inspections, deposit deductions and settlement; ends a lease at its term. Reads the policy. |
| `manager` | Held **together with** `staff` (roles do not include one another, so a manager is assigned both). Changes the two numbers of the policy, ends a lease before its term, and reads how many leases each morning charged and how many it could not. |
| `rent_clock` | Nobody holds it. The platform acts as it to charge each month on its due day and to mark an unpaid month late. |

## What is refused or waits

Each refusal below was driven on a running stack, as the people it names.

- **A second running lease on a property**: refused (`property` is unique while the lease is running).
- **A month charged twice**: refused (`charge_key`, the lease and the month, is unique). A month is charged only at the lease's rent, on the lease's due day, within the lease and while it is running.
- **Late rent**: every morning at 6:00 UTC one schedule charges its month to each running lease whose due day it is; one refused holds no other back. Unpaid after the policy's `late_rent_days` (read the day the month is charged), the clock marks it `late`. Recording a payment needs the day it was received and the amount.
- **An estimate above the limit waits for the owner of its property.** Staff cannot go ahead on it, staff and other owners cannot approve it (to another owner it does not exist); its decider is the `landlord` the estimate states, which a binding holds equal to the landlord of its lease, and work cannot start until it is cleared or approved. Within the limit staff go ahead without asking. An owner's refusal needs a reason; the request is then closed without work.
- **The limit and the late-rent days** are values of one record, `rental_policy`, that only the manager changes. A change applies from the next estimate or the next month charged, with no publication.
- **The deposit**: a lease ends (at its term, by staff; before it, by the manager), is inspected, deductions are recorded with their reason, the deposit is settled with the amount returned, and only then the lease closes. A deduction or a refund above the deposit is refused, and so is closing with a refund that is not exactly what remains after the deductions.
- **Who sees what**: every row a person reads is theirs by a reference held equal to its source. A property names its `landlord`; a lease names its `renter` and its `landlord` (a binding asserts the lease's landlord is the property's); an estimate names its `landlord` (asserted equal to its lease's). The rent months, repair requests and deposit deductions carry a read-time `is_mine_as_renter` and `is_mine_as_landlord` that navigate one reference (`lease.renter == actor`), which the grants of `renter` and `property_owner` name in `when:`. A renter or an owner naming another's row is told it does not exist.
- **A property that changes hands**: staff change `properties.landlord`. The leases and estimates already written keep the landlord they stated when they were written (a binding is judged at the write, and a stored value is not rewritten), so the previous owner keeps reading them and the new one reads them only from the next lease. Driven on a stack: after staff changed property 1's landlord, the previous owner still listed its leases. No grant lets staff change a lease's `landlord`, so the old rows stay with the previous owner until the lease ends and a new one is written for the new owner.

## What is simulated

- **No money moves.** Bank transfers, the contractor's payment and the deposit's refund happen outside the system: staff record that a rent was received (with its bank reference) and how much of the deposit went back.
- **The setup** (`rental_management.data.json`) is what the agent needs to work: the rental policy (the estimate limit and the days a rent may be late). Its rows name no owner and no invented person: whoever imports them owns them.
- The sample data (`rental_management.sample.json`) is fictional: nine people (two staff, one of whom is the manager, three owners, four renters; every address ends in `example.com`), six properties, five leases at different points
  (running, ended awaiting inspection, ended early with a deduction waiting, closed with a deduction and a refund, and a second running lease), rent months paid, late and due, and repair requests open, waiting for an owner, in progress, closed and declined.
- The assistant's wording comes from a language model, which needs a credential for each service (`primary` Anthropic, `backup` Gemini); the topic gate also embeds with a Gemini credential.
- The clock runs within about a minute of each moment. When many leases fall due on one day it goes through them in batches, all of them that morning.

## What it does not do

- **Roles do not include one another**, so the manager is assigned `staff` as well as `manager`.
- **A sum of no rows is empty, not zero, and there is no `coalesce`.** What a lease owes or has had deducted reads empty when there is nothing, and every check that uses them says so explicitly. An empty value of those means none.
- **A due day the platform was down for all day is not made up.** After an outage the clock fires the latest morning it missed, never the ones before. A month missed that way, and the month of a lease recorded
  after its due day, are charged by staff with the action `charge_rent_month`.
- **No money amounts in a currency**: amounts are plain numbers.
- Not included: renewing a lease or changing its rent (a new lease is made), several renters on one lease, partial rent payments, late fees, the contractor's invoice, a repair that is only a visit, and the owner's own statement.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`rental_management.i18n.en.yaml`, `rental_management.i18n.es.yaml`) with it:

```sh
zarel contract spec diff rental_management.yaml --replaces all
zarel contract spec apply rental_management.yaml --replaces all
zarel runtime imports snapshot rental_management.data.json --mode restore   # the setup
zarel runtime imports snapshot rental_management.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `staff`, `manager`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Set `timezone` and the hour of `every_morning` to yours. Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
