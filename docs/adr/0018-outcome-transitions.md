# 0018: An outcome says where the submission goes

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | S18, WF-1, WF-2, WF-3, WF-5, AS-7, SE-2, VT-2, VT-3, VT-7, DF-2, DF-5, I1, I4, I6, I7, ADR 0010, ADR 0017 |

## Context

WF-2 says that each outcome maps to a transition. In the engine only `send_back` did. Every other outcome, `reject` included, routed to the next step, so a request that Finance rejected ended as "all steps completed", and a rejection in the middle asked the next approver.

A published version never changes its meaning (DF-2, MVP.md 9.3). Flows with a `reject` are published, and instances run on them.

## Decision

**Setting.** A step has an optional `transitions`: a map from an outcome that it lists to one of three destinations.

```json
"transitions": {
  "reject": { "end": "rejected", "comment": "required" },
  "escalate": { "to": "director" },
  "note": { "next": true }
}
```

`comment: "required"` makes the engine refuse the outcome without one. The setting is a compatible addition to flow schema v2, as `completion` was.

**Default.** An outcome with no entry goes to the next step, also when its name is `reject`. The name of an outcome therefore never changes a flow in silence. What people mean by `reject` is written down instead: the builder, the starting shapes and the examples write `{ "end": "rejected" }`, and `coforms flow validate` warns about a `reject` with no entry. `{ "next": true }` says that walking on is meant.

**End.** The instance is done at once. The `step.completed@1` that ends it carries `done: true` and `result`, a lower-case word. The word `rejected` is the one that CoForms knows as a refusal; any other word is shown as it is written. An instance that completes its last step has no result, as before. The status, the tracker, the board, the timeline and the PDF read the result from the log. The steps after the end stay "not reached". An outcome that ends as `rejected` does not need the required fields of its step, because they are what an approval needs; the values that it carries are validated as always (FM-4).

**A later step.** The instance goes to the named step and leaves out the steps between. No skip condition is read on the way, the one of the named step included: a condition says what happens when nobody decides, and here a person did. This is what "ask the director" means for a purchase so small that the director is normally skipped. A send back enters its step in the same way. The event records each step it left out in `skipped`, with `outcome` in place of `condition`.

**An earlier step.** This is a send back with its rules (WF-3): it needs a comment, it records a `step.sent-back@1` with the outcome, a new revision and the note, and a return to the request form makes the instance a draft again. Like a send back it captures no values. `send_back` itself has no entry, because the person names its step each time.

**Group steps.** A decision that closes the step takes the transition of its outcome: the one that does not approve at once, the approving one when the policy is met (ADR 0017).

**Comment and mail.** A completion now takes an optional comment. The one that ends the instance with a result is readable by everyone who may read the instance, as the reason of a cancellation is. The starter gets an email with the result and the comment.

**Undo.** The outcome is undone like any other (WF-5): the instance is back on its step, and the starter is told, because the email reached them.

**Checks at push.** The reader refuses an outcome that the step does not list, an unknown step, the step itself, an entry for `send_back`, `transitions` on the request form, and a step from which no chain of outcomes reaches an end. `send_back` does not count as a way to the end, and skip conditions are not assumed. A group step cannot send its approving outcome back.

A change of `transitions` is structural (DF-5): it needs `flow.build`.

## Alternatives

- **End every `reject` in a new release.** Rejected. It changes published versions and running instances (DF-2).
- **A flow `schemaVersion` 3 in which `reject` ends by default.** Rejected. A name would carry behavior that the file does not show, and "deny" or "refuse" would still walk on.
- **A new event type for the end.** Rejected. One decision is one event (ADR 0017), and a reader of `step.completed@1` already knows `done`.
- **A new state `rejected` beside `done`.** Rejected. The result can be any word, so a client would meet states that it does not know. `done` with a `result` stays readable.

- **Read the skip condition of the named step.** Rejected. A person would choose "ask the director", and the request would end as approved because the amount is small.

## Consequences

- A flow published before this keeps its meaning. Its owner sees the warning and publishes a new version.
- A comment that a step requires also applies to each approval of a group step when `approve` requires it. The directory, which closes a group step after a deprovision, writes none.
