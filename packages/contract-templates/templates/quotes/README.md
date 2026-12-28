# quotes

A services business prices jobs and is paid for them: a customer describes the job, sales prices it from the price list and sends it, and the customer accepts the exact total they were told and pays that amount on a hosted checkout page. A sent quote does not move, a later change of the price list touches none, and a large discount waits for another person's signature. It is an **example**, not a solution to run as it is: the cycle closes from the request to the finished job or the refund, but it needs your own payment provider account, your prices and your limit. The request it answers is in [request.md](request.md).

## Roles

| Role | May do |
| --- | --- |
| `customer` (auto-assigned) | Ask for a quote for themself, withdraw it, ask for a change, accept it, decline it, pay it, and cancel a payment that is not finished. Read their own quotes, and the price and the lines of one only once it was sent (a request withdrawn before that never shows them); read the price list. Use the assistant. |
| `sales` | Read every quote; add and correct its lines, give a discount, send it, take it back, turn a request down, and record that the job is done. Keep the price list. |
| `sales_manager` | Read every quote; sign a large discount somebody else asked for; refund a paid quote; set the discount limit. |

`quote_clock` is held by nobody: the platform's clock lets a quote expire as it. `admin` is the platform's role for the tenant's owner; the person who owns a tenant born from this template works it as `sales` and `sales_manager`, and somebody else signs the large discounts they send.

## What is refused or waits

- **A total that is not the quote's**: accepting states the total, and any other amount is refused. What was accepted is what the checkout charges, and nobody changes it afterwards. The customer confirms the acceptance.
- **A price that is not the list's**: a line's `unit_price` must equal the item's own at the moment it is written.
- **A sent quote does not move**: its lines, discount and validity change only while it is being priced. To change it, it goes back and is sent again. When a line is changed and the quote is sent at the same moment, only one of the two stands.
- **A large discount waits**: above `sales_policy.discount_limit_percent` of the subtotal, sending the quote is held (`409 pending_person_decision`) until a sales manager other than whoever sent it signs. The quote stays unsent until then.
- **A quote with no line, or a discount of the whole subtotal**, is not sent.
- **A decision with no reason**: turning down, sending back, declining and refunding state why, not in the very words an earlier step left.
- **An expired quote** is not accepted: `valid_days` after it was sent it expires, and the customer may ask for it again.
- **Paid by hand**: only the payment's result marks a quote as paid. A failed or abandoned payment leaves it payable again.
- **Another customer's quote** answers 404.

A refund returns the whole amount, and whoever asks for it confirms it.

## What is simulated

- **The payment**, until you connect your own account of the provider to the `merchant` service. The checkout page is the provider's, so no card detail reaches the contract.
- **The setup** (`quotes.data.json`) is what the agent needs to work: the discount limit and the six items of the price list. Its rows name no owner and no invented person: whoever imports them owns them.
- **The sample data** (`quotes.sample.json`) is fictional: five people and five quotes with their lines, standing on the price list of the setup. None is paid, because only a payment's result makes one so.
- The LLM and embedding services need a credential for their providers.

## What it does not do

- Part of a unit: a quantity is a whole number of the item's own unit, so every total is whole cents and the checkout charges exactly what was accepted. Price a smaller unit to sell less than one.
- Taxes, a deposit, instalments or a part refund: a quote is one total, paid and refunded once.
- Issue an invoice, or schedule the job.
- Send the quote by email: the customer reads it through the assistant or the application.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`quotes.i18n.en.yaml`, `quotes.i18n.es.yaml`) with it:

```sh
zarel contract spec diff quotes.yaml --replaces all
zarel contract spec apply quotes.yaml --replaces all
zarel runtime imports snapshot quotes.data.json --mode restore   # the setup
zarel runtime imports snapshot quotes.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `sales`, `sales_manager`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Set your price list, your currency, your discount limit and your payment provider. Keep `roles`, `authorization`, the labels and the data in step; validate again.
