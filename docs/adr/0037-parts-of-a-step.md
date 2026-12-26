# 0037: Several offices decide side by side, as parts of one step

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-25 |
| Refs | WF-6, WF-1, WF-2, WF-3, WF-5, AS-7, AC-4, FM-3, SE-3, SE-4, S20, I1, I5, I7, I10, I13, ADR 0017, ADR 0021 |

## Context

Legal, finance and IT often read the same request, and none of them needs the answer of another. As three steps the request waits three times. ADR 0017 lets one group of people decide on a step, but "two of these seven" is not "one from each office". WF-1 holds: a request has one active step.

## Decision

**A step has parts.** `parts` on a step lists two or more, each with a `key`, `targets`, and optionally a `label`, a `completion`, a `skipWhen`, `fields`, a reminder and a deadline. A step with parts has no `targets`, `completion` or takeover of its own and captures no values, as a group step does. The request form has no parts. Outcomes, their labels and where they lead belong to the step, so every office has the same buttons.

**A part is a group round inside the round of the step.** The step closes when each part that applies has approved. Any other outcome in one part, and a return, closes the step at once. There is still one closing event for each round (ADR 0017), and it records what the other parts had. So two parts that decide at the same moment complete the step once (I5).

**A part that does not apply is skipped with its reason.** The conditions are read when the request enters the step, and the event records them (I13). When no part applies, the step is skipped as a step is.

**A decision names its part.** A person in one part may leave it out. A person in more than one must name it each time, also when only one of their parts still waits. Without this rule a request that is sent twice could decide for the second part (I1). Each part has its own decision of that person.

**Each part is a round of its own for a stand-in too.** A stand-in ([ADR 0038](https://coforms.aesv.io/docs/adr/0038-a-stand-in.md)) decides once in a part, for the person or for themselves. In another part of the same step they can do the other. So a read answers `myParts`: each part that waits for the reader, for whom, and with which outcomes.

**The grant stays on the step.** `step.outcome:<name>` on `flow:<slug>/step:<key>` says that a person may choose an outcome there, and the targets of the part say for which part. A grant for one part would say the same thing twice, and the two could differ. So there is none.

**One part without people stops only itself.** The task goes to the queue of requests without an assignee, and the alert to the owners names the part. The other parts decide meanwhile. The step cannot complete until an owner gives the part to somebody (I10).

**People see the fields of their part.** `fields` narrows what the step shows (FM-3). Somebody in two parts sees both lists. Visibility everywhere else follows ADR 0021.

**Timers belong to a part.** A part without its own reminder or deadline has the step's. Its timers stop when it approves, and go on when that decision is undone.

## Alternatives

- **Parallel branches of steps.** Rejected here. They need a join, several active steps, and a rule for a return out of one branch, and every read of "the step of a request" changes. MVP section 6 keeps them out.
- **A count for each target of a group step.** Rejected. It has no name to show, no condition, no fields and no deadline for an office.
- **An event when a part completes.** Rejected. The decisions already say it, and a second closing event could disagree with the first.
- **Outcomes for each part.** Rejected. Two parts could then ask the request to go to two places.

## Consequences

- A condition on a later step reads the answers of the form and `context`. It cannot ask what a part decided, as it cannot ask for the outcome of a step today.
- An office that has to fill in a field needs a step of its own.
- The projection needs no migration. The parts stand in `tasks.completion` beside the policy, and a timer names its part in its payload.
- A flow without parts has the same canonical file, the same hash and the same events as before.
- The reports give the time of each part, so the slowest office of a step is visible.
