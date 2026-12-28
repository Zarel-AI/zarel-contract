# Food delivery assistant

We run a restaurant that delivers. We want customers to order by talking to an assistant, and the restaurant's staff and drivers to move each order along from their side.

1. **Ordering.** A customer asks what is on the menu and what it costs, and picks dishes, with how many of each (1 to 99) and notes such as "no onions". If a dish is not on the menu, the assistant says so and offers the menu. Anyone may ask about the menu; only customers can order.
2. **The total.** Before anything is charged, the assistant shows each line (quantity times price) and the total in dollars. The price a customer saw is the price they pay, even if the menu changes meanwhile. An order with no dishes is never charged.
3. **Confirm, then pay.** The assistant asks for an explicit yes before the order goes to payment, and never asks twice. The customer then pays on a secure payment page; the assistant never sees card details. They are told if the payment worked. If it failed or expired, they may try again or cancel.
4. **Kitchen and road.** Once paid, the restaurant starts preparing the order. The restaurant assigns a driver, who picks it up and delivers it. Each person does only their own step.
5. **Cancelling and refunds.** A customer may cancel, after confirming, while the order is unpaid, or paid but not yet started in the kitchen; in the second case they get all their money back. Once the kitchen has started, only the restaurant may refund part of it, an amount it chooses and confirms, and it may refund the rest later. If a refund does not go through, the order stays as it was.
6. **Failed deliveries.** If a driver cannot deliver, they say why. The restaurant decides: send it out again, refund it in full (after confirming), or close it without a refund (after confirming).
7. **Notices.** The customer gets a message on Telegram when the order is being prepared, is on its way, is delivered, could not be delivered, is cancelled, refunded, partly refunded or closed.

**Never without a person's explicit yes:** charging an order, cancelling one, any refund, and closing an undelivered order without a refund. The assistant proposes; the person decides.

**Who sees what.** A customer sees only their own orders and can change only their own open order. The restaurant sees and manages orders and the menu. A driver sees only the orders assigned to them, with the customer's name, phone and address, and nothing else.

*Example*

> *Customer:* Two margherita pizzas and a cola, please, no olives on the pizzas.
> *Assistant:* Two margherita ($12 each) and one cola ($4) = $28. Place the order and go to payment?
> *Customer:* Yes.
> *Assistant:* Done. Pay here to send it to the kitchen. [payment page]
