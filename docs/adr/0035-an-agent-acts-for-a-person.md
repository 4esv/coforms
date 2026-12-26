# 0035: An agent acts for one person, with a key of its own, and never decides

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-25 |
| Refs | S19, AG-1 to AG-5, AC-1, AC-4, WF-2, DX-1, I1, I4, I8, I14, I16, A4, A8, A9, ADR 0004, ADR 0010, ADR 0012, ADR 0021 |

## Context

People use assistants to read requests, to fill in forms and to build them. An assistant that has the session of its person can do everything that the person can, an approval included, and the record then says that the person did it. Nobody can tell afterwards who read the request and who decided.

An agent is not a person either. A grant to it would make it a second kind of user, with rights that outlive the reason for them.

## Decision

**A key, not an account.** A person makes a key for an agent. The key has a name, what the agent may do, the forms it is for, and an end date. A request with it has the person as its principal and names the agent beside them. The rights are those of the person at that moment, less what the key does not allow. An agent has no grant, no group and no session, so there is nothing to clean up when the person loses a right: the agent loses it in the same moment.

**The record names both.** An operation and its event have `via`, the id of the agent. `actor` stays the person. Every read that shows an actor shows the agent too.

**One table decides, and it refuses by default.** `engine/agents.ts` holds every intent and every route of the API with what a key needs for it. What the table does not hold is refused, and a test fails when a route or an intent is missing there. No key can choose an outcome, sign, publish, change access, take or give away a task, or undo. The answer is 403 with the code `agent-refused`, and it says what the key may do or that a person has to do this.

**The forms of a key narrow every read.** For an agent of one form, a request of another form does not exist: not in a list, a count, a search, a notification or an error. The grants are narrowed to the forms before the engine sees them, and a request that a person reads for another reason than a grant is held against the forms too.

**A prepared decision is an event and not a state of the request.** `task.prepared@1` holds the outcome, the comment, the answers and the reasons that an agent proposes to its person. It moves no version, holder, step or timer, so nobody's view gets stale. Only the people who can take the task read it. It keeps a hash of each answer that the person saw, so a later read says which answers changed since. The newest one of each agent counts.

**A proposal is for one part of a step.** On a step with parts ([ADR 0037](https://coforms.aesv.io/docs/adr/0037-parts-of-a-step.md)) the agent names the part when its person has more than one, as the person does when they decide. The event always holds it. Only the people of that part read the proposal, it fits no decision on another part, and it is out of the way when the part has approved, by whomever.

**The decision says what was prepared.** The person names the prepared decision that they had in front of them. The engine compares the outcome, the comment and the answers, and writes `prepared: { id, changed }` on the event of the decision. A client cannot say `changed` itself.

**What is stored.** The making and the end of an agent are `config.agent.changed@1` operations (I14). The key is `cfa_<agent id>_<secret>`. The table `agent_keys` holds the SHA-256 of the secret and when the key was last used, to the minute. Neither is on the log, so a rebuild keeps the table, and a backup in JSON leaves it out: after such a restore the agents are there and each needs a new key.

**The end.** A key stops at its date, when its person or an administrator ends it, and in the transaction that deactivates its person. An installation turns all of them off with `agents.enabled`.

## Alternatives

- **An agent as a principal of grants.** Rejected. It needs its own review of access, and it keeps its rights when the person who wanted it leaves.
- **The session or token of the person, with a header that names the agent.** Rejected. The agent could leave the header out, and it could decide.
- **OAuth clients in the identity provider.** Rejected for now. The scopes of a token say nothing about forms or outcomes, the demo directory has no provider, and a person could not make a key without an administrator.
- **A list of what an agent may not do.** Rejected. A new route would be open to every key until somebody thinks of it.
- **A prepared decision as a comment.** Rejected. A comment cannot fill the dialog of a decision, and nothing would record whether the person changed it.
- **A decision that takes effect after a time when nobody objects.** Rejected. It is a decision that nobody made (AG-3).

## Consequences

- An agent does not open the realtime channel. It reads again.
- A person who accepts everything unread is still the one who decided. The record shows how often they changed something; it does not prove that they read.
- A new route or intent needs its line in the table, and a new list needs a test with an agent of one form.
- A key is a bearer token. Whoever has it is the agent until somebody ends it. That is why it has an end date and one place that ends it.
- An agent reads what its person reads and can carry it elsewhere. CoForms cannot see that, and `docs/agents.md` says so.
