# Investment account

An agent for an investor's account, from the investments they hold to the money in their bank. The investor sees their positions and their cash, places stop-loss orders and changes or cancels them, sells a position now, and withdraws cash to one of their own payout accounts. The back office loads prices, approves the orders past an asset's review threshold, executes them, and pays or rejects the withdrawals. Each case is taken to its close. The broker is simulated.

## Roles

| Role | May |
| --- | --- |
| `investor` (assigned automatically) | Read and list assets; create a stop-loss order, a sale and a withdrawal request. |
| owner of a record | Read their own cash, positions, payout accounts, sales, orders and withdrawals; change the units or trigger price of their own active order; cancel their own order while it is `requested`, `active` or `approved`. |
| `back_office` | Load assets and their prices, distances and thresholds; load each investor's cash, positions and payout accounts and give them to their owner; approve or reject a `requested` order, cancel one, and mark an `active` or `approved` one `triggered`, writing its executed price and proceeds; send a triggered order to the broker; pay or reject a withdrawal; manage users. |
| `order_router` | Held by no person: the role the `route_order` flow runs as. It reads a new order and moves it out of `requested`, to `active` or to `approved` through the back office's signatures. |
| `price_feed` | Held by no person: give it to a market feed's API key. It reads an asset's symbol, name and price, and writes its price and nothing else. |
| `admin` | Read and write the reference data (assets, cash, positions, payout accounts, users); read every order, sale and withdrawal. It holds no order or withdrawal transition. |

## What is refused or waits

- **Every order, sale and withdrawal needs the investor's explicit confirmation** (`approved_by: actor`), and a trigger price at or above the current price asks again, because the order would trigger at once.
- **An order worth more than its asset's review threshold waits for the back office** (`review_required`), and is approved by two different people of the back office (`two_signatures_for_approval`, `approved_by: others`, `approvers: 2`). The investor cannot approve it. Below the threshold the router makes it `active` at once.
- **An order is judged against the asset's price**: refused when no price is loaded, when it asks for more units than the position holds, or when its trigger price is further from the price than the asset's `max_distance`.
- **An active order changed past the threshold is refused** (`change_over_threshold`): the investor cancels it and places a new one, which is routed again. Only an active order can be changed.
- **Executing an order is a sale**, at the asset's price at that moment, of units the position still holds, and only once its trigger price is reached. Its proceeds are units times price, and it is final.
- **A sale now** is at the asset's current price; it is refused if the price moved since it was shown, or if no price is loaded.
- **A withdrawal cannot exceed the cash available**, and goes only to one of the investor's own payout accounts.
- **Cash and positions are never written by a sale or an order:** what is held and what is available are read from the sales, the executed orders and the withdrawals, so they cannot disagree.
- **No advice:** the topic gate keeps the agent to the account, and asking which price to choose gets a fixed refusal.
- **Quotas:** `public` is capped in turns per session and per day.

## What is simulated

- **The broker.** A triggered order is sent to `banco-demo.zarel.ai`, Zarel's own demo bank, which answers deterministically and says in every answer that nothing was sold. Its answer goes to the model only; no rule reads it. Outside Zarel's installation, point `mcp_servers` at your broker's MCP server and store its token for the tenant (`PUT /runtime/credentials/mcp_server/broker`).
- **The market.** There is no market feed in the setup: the back office loads each price by hand. A feed is given the `price_feed` role.
- **The money.** A sale and an executed order credit the cash in the record; a paid withdrawal is a status. Nothing reaches a bank.
- **The setup** (`investment_account.data.json`) is what the agent needs to work: the two assets, their prices and their review threshold of 3,000. Its rows name no owner and no invented person: whoever imports them owns them.
- **The sample data** (`investment_account.sample.json`) is fictional: two back office people, an investor holding Acme and Globex, and a second investor (`rival_investor`) the first cannot see, with their cash and payout accounts. Money is in EUR.
- The LLM services need a credential for their providers.

## What it does not do

- Buying, depositing, recommending investments and performance reports. Long positions only.
- Nothing triggers an order by itself: the back office marks it triggered when the price reaches it.

## Example change

`second-version/` lets the investor make the change the first version refuses. An active order changed past its asset's review threshold takes a new transition, `active -> requested`, and the rule `route_changed_order` routes it again, so it waits for the back office like a new order and the investor cannot approve their own change. The `change_stop_order` action gives way to that transition, and the check `change_over_threshold` now refuses only a change that leaves the order active. The labels change only that check's message.

## Validate and publish

Validate offline, with its labels, the way a publish judges it:

```sh
npm test -w @zarel-ai/contract-templates
```

Publish into a tenant you own, signed in with the `zarel` CLI: point it at your application (`zarel config set tenant <name>`; on a stack of your own, also `export ZAREL_BASE_URL=https://<name>.<your zone>/v1`, because the CLI otherwise derives the hosted zone's addresses and its provider answers `invalid_target`), then `zarel login`. `apply` publishes the labels that sit beside the contract (`investment_account.i18n.en.yaml`, `investment_account.i18n.es.yaml`) with it:

```sh
zarel contract spec diff investment_account.yaml --replaces all
zarel contract spec apply investment_account.yaml --replaces all
zarel runtime imports snapshot investment_account.data.json --mode restore   # the setup
zarel runtime imports snapshot investment_account.sample.json --mode restore   # the sample: a demo's, not a customer's
```

Set `metadata.tenant` in each data file to your tenant's name before importing it. The setup is imported first, as the tenant's owner holding `back_office`; its rows name no owner, so the importing owner owns them. Whoever uses the template decides who receives what: a customer's agent gets the setup alone, and only a demo imports the sample, afterwards, as an owner holding the roles of the sample's people so that they can create every record it holds.

## Start from it

Copy this directory, rename the files and `metadata.domain` together, and keep the label files beside the contract under the same base name. Rename roles, states and fields to your business, and keep `roles`, `authorization`, the labels and the data in step; validate again.
