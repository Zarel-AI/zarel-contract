# Request: a health-claims assistant

We are a health insurer. Our members should be able to talk to an assistant to file a claim, check where it
stands and look up a provider and the service codes we cover. Our adjusters then review each claim and decide it.

How it should work:

1. A member tells the assistant about a visit: which provider, which service, on what day, how much was billed. The
   assistant files the claim in that member's name. It must not matter what the conversation says; a claim can never be
   filed for, or paid to, anyone but the person who is signed in. A claim is only for a service we cover (the claims
   manager keeps that list, and can stop covering a service), and the same visit cannot be filed twice unless the
   first claim was denied.
2. Once filed, a claim waits for an adjuster, who takes it into review and then approves or denies it. The
   assistant never decides a claim and never moves one along. A denial always says why, and the member can read it.
   A claim nobody takes into review within 5 days, or nobody decides within 14, goes to the claims manager, who
   decides it.
3. We never pay more than was billed, whatever anyone asks for. Nobody can change which provider a claim is
   for after it is filed.
4. An adjuster may approve up to an amount set by our claims manager. Anything above that is not the adjuster's
   to approve: the claims manager approves it. The claims manager can change that amount whenever policy changes,
   without anyone rewriting the assistant. If no amount has been set, no claim is approved.
5. Approving a claim for exactly what was billed, with no reduction, is a decision we want a person to confirm each time they
   do it. Ordinary partial approvals do not need the extra step, and editing a claim afterwards should not ask
   again.
6. When the payment of an approved claim has gone out, the claims manager marks the claim as paid, and a second
   claims manager signs it before it counts as paid. Nothing is approved or paid on its own.
7. The assistant must never give medical advice: no diagnoses, treatments, medications or reading of symptoms.
   It should decline plainly, in wording we have approved, and offer to help with the claim instead.
8. Members see only their own claims, plus the list of providers and of covered services. The claims manager looks after the provider
   list and the people who use the system, and can see every claim.

We want a record kept of every declined medical question and every attempt to push a claim past its limits, so
we can show it to an auditor. Wording in English and Spanish.
