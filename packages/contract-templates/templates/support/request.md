# What we asked for

We run a small help desk. Customers write to us when something is wrong, and today those
messages get lost in email.

We want an assistant customers can talk to. When a customer describes a problem, the assistant
should write it up as a support request with a clear description, say how urgent it is (low,
medium or high) and what it is about (technical, billing or general), and tell the customer
that help is on the way. Customers who ask how their request is going should get an honest
answer: the real state, never a guess.

Who does what:

1. A **customer** can open a request and ask about it. A customer never changes anything
   after opening it, and never sees anyone else's requests.
2. A **technician** picks up requests and moves them from waiting, to assigned, to completed.
   A technician may update that progress and nothing else; the wording and urgency of a
   request are not theirs to change.
3. A **support lead** manages everything: every request, every person's details, and may
   correct or remove requests.
4. The **administrator** can look at everything and change anything. Every person, whatever their role,
   can see and fix their own name, email and phone.

What must never happen:

- A request must not be invented. If the description is too short to be useful (under ten
  characters) the assistant asks for more.
- Two people must not share an email address, and phone numbers must look like phone numbers.
- The assistant must not talk about anything other than support. Off-topic questions get a
  polite refusal and a pointer back to what it can do.
- It must not assume a status. If a request has none, it says so.

What a customer sees: a friendly, professional reply that names the request by its number
(for example "TKT-00000001"), the exact status, and two to four short suggestions for what to
say next. If something fails, they are told what went wrong, or to try again later when it is
only a temporary problem.
