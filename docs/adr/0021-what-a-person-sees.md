# 0021: A person sees the fields of their own steps

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | VT-3, VT-4, VT-5, VT-8, VT-9, FM-3, FM-8, OU-1, I4, I6, I8, ADR 0014, ADR 0019 |

## Context

The read of a submission left out the fields that its open step does not show. The other reads did not. Whoever might read a submission got every value and every comment from the log, printed the form of any step, and read the comment of a send back in the timeline although the notes of the read withheld it. The open step also decided what everybody saw, so a starter read the answers of the approver whose turn it was.

## Decision

`visibleSteps` (`engine/visibility.ts`) answers which steps of a submission a person has. A field is visible to a person when one of those steps shows it, after its rules.

- The starter has the request form.
- A person has each step that they were an assignee, a holder or a decider of.
- A holder of `instance.read` on the flow has every step, and reads every field.
- A draft is its starter's alone (ADR 0014).

Every way out asks it:

- **The read of a submission** shows the open step to the people who have it, and to anybody else the last step that was theirs. The starter keeps reading what they sent.
- **The PDF** prints a step that the person has, and refuses another one with 403.
- **Signatures** show with their field, and a reader who does not have every covered field gets no hash (ADR 0020).
- **The CSV file** has an empty cell for a field that the reader does not see.
- **The log, the timeline, the change feed and the state** pass `readableEvents` (`engine/readable.ts`). It takes values, signatures, comments and side effects out of the answer. The log itself stays as it is (I4).
- **A comment about a field** that a person does not see is absent for them, with its thread, also in the counts and on the realtime channel. It cannot name such a person, and nobody can write one about a field that they do not see.

The comment of a send back or a decision is a part of the decision, and not an answer of a step. Everyone who reads the submission reads it, in every way out: the read, the timeline, the log, the notifications and the PDF. "Approved with conditions" binds the starter and the next people, so it never shows without its conditions. The dialog of a decision says who will read the words before they are sent.

A form may keep them for one step with `commentReaders: "deciders"`. Then the comment follows the notes: its author, the holders of an outcome scope of its step, and for the request form the starter. No email carries it to anybody else. The comment of the decision that ended the submission is for everyone who reads it also then, because it says why it ended.

A comment of the conversation keeps its own rule (ADR 0019): one for the people who decide stays with them.

`org.grants` alone gives the whole log and not what people wrote in it: an administrator sees that each event happened, and its values only as far as they may read the submission. What a starter typed into a draft and did not send stays theirs for every reader.

## Alternatives

- **Keep the comment of a decision with the people of its step, always.** This was the first decision here. Rejected after use: the starter read "Approved with conditions" and could not find the conditions, and the person who placed the order did not know them either. People write a comment to a decision so that the others follow it, and a step where they do not can say so.
- **Hide by the open step alone, everywhere.** Rejected. The answer would change with each step, so a person could wait for the step that shows more.
- **A list of readers on each field.** Rejected. The steps already say who works with which field (FM-3), and a second list would disagree with them.
- **Refuse the log and the timeline to everybody but the flow owner.** Rejected. The starter follows their request there (VT-5).

## Consequences

- A flow published before this decision shows the comments of its decisions to every reader of the submission from now on, also old ones. A step that must keep them needs `commentReaders`; a new version applies to new submissions.
- A flow author who wants the starter to see an answer of a later step puts the reader on that step or says it in a comment. The request form can also hold the field without `editable`.
- Who has a task, the outcomes and the reasons of a takeover, a reassignment and a close stay visible to every reader of the submission.
- A rule can still tell a person something about a hidden field, when it shows or hides a field of theirs because of it. That is the author's choice (FM-2).
- A new event type that holds an answer or a comment under a new name needs a line in `readable.ts`. The property test in `server/demo/privacy.test.ts` reads every submission of the demo organization by every way for every person, and fails when a way says more.
