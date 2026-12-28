# Request: an incident desk assistant

We run an online service and want an assistant that helps our engineers deal with outages in an orderly way.

When something breaks, the assistant should log it with a title and how serious it is (critical, high, medium or low). From there every incident follows the same path: it is noticed, sorted, looked into, a fix is chosen, and the fix is carried out. At the end it is either solved, handed up to someone more senior, or marked as failed. Nobody should be able to skip a step or jump straight to "solved".

The assistant should write down what it thinks the cause is and how sure it is, as a number from zero to one. It should say why it thinks so, stay conservative, and hand the problem to a person when it is unsure rather than guess.

1. An automated watcher reports a spike of errors. The assistant logs it as a critical incident.
2. The assistant looks into it, records a probable cause and its confidence, and proposes a fix.
3. Before any fix is carried out, a person must confirm it. If nobody is at the keyboard (the assistant is working on its own), the fix waits until a different person approves it.
4. If the fix works, the result is written down. If it does not, or the case is too risky, the incident is handed up with the reason.

Who does what:

- Our reliability engineers and the engineer on call can read every incident, write down the diagnosis, the chosen fix, its result and the reason for handing something up, and confirm or approve a fix. They also move an incident along the path, one step at a time and never skipping one.
- The automated side logs incidents and may move them along the path as well.
- An administrator can also delete an incident and manage the list of people.
- Every staff member can see the list of colleagues, and can correct their own name, email and team.

What must never happen without a person's approval: carrying out a fix. The assistant should also politely refuse to talk about anything that is not about incidents.
