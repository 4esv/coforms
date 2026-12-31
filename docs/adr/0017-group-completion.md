# 0017: A step can wait for the decisions of several people

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | S17, AS-7, AS-2, AS-4, WF-1, WF-2, WF-3, WF-5, SE-3, SE-4, ID-5, I1, I4, I5, I10, I13, ADR 0010 |

## Context

A step had one completion policy: the first person to claim the task owns it, and the holder's outcome completes the step (AS-2). A committee sign-off needs the decision of each member, or of a stated number of them. AS-7 adds it inside the one active step (WF-1). Parallel steps stay out of scope.

In the engine an outcome has one of two transitions. `send_back` moves the instance to an earlier step. Every other outcome, `reject` included, completes the step and routes to the next one.

## Decision

**Setting.** A step has an optional `completion`: absent or `"first"` is today's behavior, `"all"` needs every decider, `{ "count": n }` needs n of them. A step with `"all"` or a count is a *group step*. The setting is a compatible addition to flow schema v2, as `takeover` was, so `schemaVersion` does not change.

**Deciders.** The targets resolve when the instance enters the step. The entering event records the members (I13), and those people, each once, are the deciders. The set does not follow the group afterwards, so "all" keeps one meaning. This is the exception to the live resolution of AS-4. A send back that enters the step again starts a new round with a new set and no decisions.

**Decisions.** There is no claim, release or takeover. Each decider records one decision: an outcome, and a comment if they want. One listed outcome approves: `approve` when the step lists it, otherwise the first one listed. An approval counts toward the policy. Any other outcome closes the step at once and takes its normal transition: `send_back` returns to the named step with its comment, and the rest complete the step with that outcome. `step.outcome:<name>` still authorizes each choice (AC-4).

**Events.** An approval that does not meet the policy is a `step.decided@1`. The decision that closes the step is the event that always closes a step, `step.completed@1` or `step.sent-back@1`, written by the decider, so one operation is one event and each round has exactly one closing event. A completion that closes a group step says in `decision` whether its actor decided.

**Version check.** A decision is accepted from any view of the current round. A view from before the round is stale. Another member's decision does not make a view stale, because decisions do not overwrite each other (I5, A1). The server appends an operation only if the instance has no newer event than the log the engine decided on. Otherwise it reads the log and decides again. Two decisions at the same moment therefore both land, and the second one sees the first and closes the step.

**Form.** A group step captures no values. Two people who edit one field would overwrite each other in silence. The reader refuses a group step that lists `editable` fields, and refuses a group policy on the first step, which has one author (ADR 0014).

**When the set changes.**

| Change | Effect |
|---|---|
| Nobody resolves, or fewer than n | The task is in the Unroutable queue and the owner gets the alert (I10). The people who did resolve can still decide. |
| A decider is deprovisioned | They leave the set (`step.decider-removed@1`). A decision they already made stands. If the policy is now met, the directory completes the step with the approving outcome. If too few people remain, the task is Unroutable. |
| A flow owner reassigns | The named person joins the set. With `from`, they replace a decider who has not decided. |
| The escalation adds targets | They join the set. "All" then includes them; a count does not change. |

**Undo.** A decider can undo their own decision while the round is open, also when others decided later, because each decision stands alone. The decision that closed the step is undone as any completion is, and the other decisions stay. The undo of a completion that the directory made leaves the step open with its policy met; it closes with the next decision. When nobody is left to make one, the task is Unroutable, the owner gets the alert, and a reassign adds a person. An undo that opens the step again also takes out the deciders who left while it was closed or withdrawn, and its event names them (`left`).

**Messages.** Each decider gets the assignment email. Reminders and the escalation go to the people who have not decided at that moment, one email each. The inbox shows the task under My tasks to those people only.

## Alternatives

- **One task and one claim for each member.** Rejected. A claim protects work that only one person can do. Nobody can take another member's decision, so the claim would be a step with no meaning.
- **A separate completed event after the last decision.** Rejected. It needs two events for one operation, and a crash or a retry between them would leave a step that is decided and open.
- **Follow the group live.** Rejected. A new member would undo the majority that others reached, and "all" could never be checked against the log.
- **Merge the field edits of the members.** Rejected for now. It needs a rule for conflicting values and a way to show it. A flow can collect values in a normal step before the group step.
- **Count rejections, and close when approval is impossible.** Rejected. AS-7 states that a reject moves the instance at once.

## Consequences

- The interface shows decision buttons to a decider with no claim first.
- A person who must sign and holds no outcome scope on the step blocks "all" until an owner replaces them.
- The append check closes a race on the server for every action on an instance: two claims at the same moment could both land before.
