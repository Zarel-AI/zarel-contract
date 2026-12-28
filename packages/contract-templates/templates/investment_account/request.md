# Investment account assistant

We hold our clients' investments and their cash. We want each client to manage their account by talking to an assistant, and our back office to handle what needs a person.

1. **What I have.** A client asks what they hold and how much cash they have available, and sees only their own account.
2. **Stop-loss.** A client asks to sell a position if its price falls to a level they choose. The order is refused if it asks for more units than they hold, if we have no price for the asset, or if the level is too far from today's price for that asset. If the level is at or above today's price, the assistant warns that it would trigger at once.
3. **Large orders wait.** Each asset has a review amount. An order worth more than that waits for our back office, and two different people of the back office approve it. The client cannot approve their own order. Smaller orders are active at once.
4. **Changing and cancelling.** A client can change the units or the level of an active order, or cancel an order that has not been executed. A change that takes an active order over the review amount is not allowed: they cancel it and place a new one.
5. **Execution.** When the price reaches the level, the back office executes the order at the price of that moment and sends it to the broker. The units leave the position and the cash reaches the account at the same time, and an executed order cannot be changed.
6. **Sell now.** A client can sell units right away at today's price. If the price changed since it was shown to them, they have to look at it again.
7. **Withdrawals.** A client asks to send cash to one of their own bank accounts, never more than they have available. The back office pays it or rejects it.

**Never without the client's explicit yes:** placing or changing an order, selling, and withdrawing. The assistant proposes; the client decides.

**No advice.** The assistant does not recommend what to buy, what to sell or which price to choose.

*Example*

> *Client:* Put a stop-loss on my Acme shares at 45.
> *Assistant:* You hold 100 Acme, priced at 50 now. A stop-loss at 45 for 100 units is worth 4,500 euros, over the 3,000 review amount, so it will wait for the back office's approval. A stop-loss may end in a sale at a different price if the market moves fast. Place it?
