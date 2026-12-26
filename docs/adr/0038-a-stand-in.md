# 0038: A stand-in acts in their own name, on what waits for one person by name

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-25 |
| Refs | #318, S21, AS-8, AS-3, AS-7, SE-2, SE-5, ID-5, A9, I1, I3, I4, I6, I8, I13, I14, ADR 0010, ADR 0017, ADR 0020, ADR 0021, ADR 0027 |

## Context

A step can go to one person: the manager of the requester, the person in a field, somebody that the form names. When that person is on leave, nobody else may take the task, so the request waits (A1). People then share a password, or ask an administrator to reassign every request. The first is a decision in a wrong name, and the second is work for each request.

## Decision

**An absence is configuration on the log.** `{ person, standIn, from, until, flows, note }` is made, changed and ended by the attributed operation `config.absence.changed@1` (I14). The person does it for themselves. A holder of `org.grants` does it for anybody, with a reason. Two absences of one person never have the same day for the same form, so there is never a question of who stands in.

**The right is computed, never stored.** `withStanding` reads the absences that run at the injected time (I6) and puts the right on the instance that one read or one write uses. No table says who may act. So the right ends at the instant when the period ends, also for a page that is open, a rebuild gives the same answers (I4), and a dry run with a moved clock shows the stand-in.

**Only what waits for the person by name.** That is the task that they hold, a task whose target resolves to them alone (`user:`, `field:`, `starter`, `manager-of:`), and a decision that a group still expects from them. A task that a team or a group can claim does not go to the stand-in: the other members are there, and to add a person to a team because one member is away would give a right that no owner of the form gave. When the person has claimed such a task, it waits for them by name, and the stand-in gets it.

**The event names both.** `actor` is the stand-in and `standsFor` is the person. The outcomes, the rules of the form and the fields are those of the person on that step, and nothing else of the person's rights is used. The stand-in may not release, reassign, remind or take over in their place, and gets none of their drafts.

**A claim by the stand-in is a claim of the person.** `step.claimed@1` with `standsFor` makes the person the holder. When the period ends nothing has to move back, and no task stays with somebody who has no right to it.

**In a group each person counts once.** A decision with `standsFor` is the decision of the person, and it counts for them. The stand-in takes part in a round one time at most, so one who decides there already decides for themselves only. Otherwise one person would be two of three. A part of a step is a round of its own ([ADR 0037](https://coforms.aesv.io/docs/adr/0037-parts-of-a-step.md)), so this holds for each part.

**What a stand-in never does.**

- Decide on a request that they submitted. If the step can wait for nobody else, the owner of the form gets the alert that nobody can act, with the reason. The request is not in the Unroutable queue: it has an assignee, who comes back.
- Pass it on. A stand-in who is away has a stand-in for their own tasks only.
- Sign as the person. A signature is always of the person who signs (ADR 0020), so it is recorded as the stand-in's own.

**An agent of the stand-in may prepare, and nothing more.** An agent has the rights of its person at that moment ([ADR 0035](https://coforms.aesv.io/docs/adr/0035-an-agent-acts-for-a-person.md)), so it can prepare for a task that its person has only as a stand-in. The event names all three: `actor` is the stand-in, `standsFor` the person, `via` the agent. The proposal is for a decision in that place, so it is gone when the right is, also when the stand-in gets the task in their own name later. The person who is away has it in the history and cannot use it, and their own agents get nothing new. No agent sets, changes or ends an absence.

**Whoever decided keeps the read.** A stand-in who decided on a request can read it afterwards, as each person who decided can. The log says so, and not the period.

**Days are days of the installation.** A person names days, and the server stores instants in the time zone of the installation. The last day belongs to the period. A period that begins today begins now, so that somebody can end one in the morning and name another person the same day. The first day of one that runs stays, because what was done on it was done under it. The longest period is a setting, 90 days by default, so that no absence becomes a silent transfer.

**The ends are durable jobs.** The worker records `absence.started@1` and `absence.ended@1`, once each (SE-5), and they carry the two emails: the open tasks to the stand-in, and what was decided to the person. They give and take no right. The kind `stand-in` is by email only, because the inbox and the line on the page already say it in the product.

**Everybody who reads a request sees who is away.** The name of the person, the last day and the name of the stand-in stand beside the assignee, because the requester has to know whom to ask. The note does not: only the two people and the administrators read it.

**A person finds a stand-in by name.** Most people may not read the directory. `GET /api/v1/me/absences/people` answers at most ten names for two letters or more, no address and no title, and only people who have signed in.

**Two writes at one time.** The base of an append names the last change of the absences, so an operation that was judged under an absence that changed since is judged again.

## Alternatives

- **Reassign the open tasks when the period starts.** Rejected. It writes to every request, new ones need the same, and the way back is a second round in which work can be lost.
- **Give the stand-in the grants of the person.** Rejected. It opens every request, form and draft of the person, and the log would no longer say in whose place somebody acted.
- **Let the stand-in sign in as the person.** Rejected. A decision in a wrong name is what the product is there to prevent (A8).
- **Send team tasks to the stand-in too.** Rejected for now, as said above. A team that has one member is the case where it would help, and there a holder of `org.teams` adds a second one.

## Consequences

- A read of a request or an inbox now depends on the time. It asks the injected clock.
- A client that shows an assignee can say that the person is away, from `away` on the same read.
- An email that says that a request was withdrawn or cancelled goes to the person and not to the stand-in.
- An undo follows the rule that it had: the stand-in can undo what they did while the undo time runs, also when the period is over.
