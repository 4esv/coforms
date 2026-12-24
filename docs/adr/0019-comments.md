# 0019: The conversation on a submission is on the log

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | VT-8, VT-3, VT-5, WF-3, SE-1, A2, A4, A8, I1, I2, I3, I4, I5, I8, ADR 0004, ADR 0010 |

## Context

People asked each other questions about a submission by mail and in chat, so the timeline missed the reason for a decision. A comment existed only on a send back and on a decision (VT-3). VT-8 adds a conversation for everybody who may read the submission.

## Decision

**An event.** A comment is a `comment.added@1`, attributed and in the one order of the log. Its operation id is the id of the comment. The conversation is a read of the log. There is no table of comments.

**Never deleted.** An author may correct their own comment for 15 minutes, on the server clock. The correction is a `comment.corrected@1`. The conversation shows the newest text and says that it was corrected, and the first text stays readable (I4). Redaction (D5) stays the only removal.

**No action on a step.** A comment changes no version and names none, so it never makes the view of a person who is deciding stale (I5). It is allowed after the end.

**Who reads.** Whoever may read the submission reads its conversation. An author can choose *the people who decide* instead: the assignees and the holders of an outcome scope of any step after the request form, the flow owner, and an administrator. The starter never belongs to them, whatever they hold. Only a person who decides can write to the others. An answer in such a thread stays in it.

**One rule for every read (I8).** `engine/comments.ts` filters the conversation, the timeline, the change feed, the log, the state and the message list. The realtime channel asks it before it tells a listener that a restricted comment exists, because a notification without content still says that something was written. The PDF holds no restricted comment for any reader, because a file travels.

**What it is about.** A comment can point at one field or one step, and can answer another comment. Threads have one level: an answer to an answer joins the first comment.

**Mentions.** A mention holds the id of a person (ID-4). The engine checks that the person may read the comment, with the grants of that person. If not, it refuses the comment and says who and why. It does not drop the name in silence. Each person gets one email through the outbox (I2, I3), which quotes the comment.

**What is new.** `comment_reads` holds, for each person and submission, the position of the last comment they saw. It is a personal mark, not an event: it affects nobody else. The page moves it only when an unread comment is on the screen, so a view of a submission writes nothing. The inbox and the list count the unread comments for a person who takes part: the starter, an assignee, an author, or a person whom a comment names.

## Alternatives

- **Comments in a table of their own.** Rejected. A second store would have a second order, and the timeline could not show a question next to the decision that it changed.
- **Edit in place.** Rejected. It breaks I4, and a reader who decided on the first text could not prove it.
- **Restricted by step, as the notes of VT-3.** Rejected. Two approvers at different steps could not talk to each other.
- **Mark as read with an event.** Rejected. It would fill the log with reads that change nothing.

## Consequences

- A submission that is back with its starter is a private draft (ADR 0014, D1). Its reviewers cannot read it, so they cannot comment, and the starter cannot name them, until it is submitted again. The starter can comment, and the reviewers see that when it returns.
- An administrator reads every restricted comment, except on a submission of their own.
- A mention needs a profile, so a person who has never signed in and whom no synchronization has read cannot be named.
