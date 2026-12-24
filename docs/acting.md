# Acting on work

<!-- description: The inbox with its three tabs, the board of submissions, claiming and completing a task, sending back with a comment, takeover, release and reassign, withdrawing or cancelling a submission, and undoing any manual action within the flow's undo window. -->

Everything a person does to a submission is an attributed, versioned operation. Each one is visible in the timeline, and each manual one can be undone within the flow's undo window.

## The inbox

The inbox (`/?inbox=1`) has three tabs:

| Tab | Lists |
|---|---|
| My tasks | The tasks you hold. |
| Available | The tasks you may claim: the open tasks of the steps whose targets resolve to you. |
| Started by me | The submissions you started, with their status. |

A task shows the flow, the step, the holder or "unclaimed", the time it started, and its due time. The header shows the connection mode; see [Realtime and offline](realtime-offline.md).

## Where every submission stands

The submissions page (`/?submissions=1`) lists the submissions you may read: the ones you started, the ones that wait or waited for you, and every one of a flow on which you hold `instance.read`. A row shows the number, the flow, who sent it, its route, who it waits on, how long it has been there and its due time. The chips filter by state and count each one, and the address holds the filters, so you can send someone the view you see.

With a flow (`/?submissions=1&flow=<slug>`) the page is a board: a column for each step with how many wait, the median time in the step, the oldest and how many are overdue, and a column for what is done. A sentence names the step that holds the flow up: the one with the most overdue, else the slowest. The board follows the flow live.

Every count covers only what you may read, so two people can see different numbers. A draft belongs to its starter alone: nobody else sees it here, and that includes a submission that a step sent back to the request form.

## Start and submit

Open a flow (`/?flow=<slug>`) and fill in the request form. Each edit is saved on your device at once and sent as it lands; the draft is private to you until you submit. **Submit** validates on the server and routes the submission to its first task. "Started by me" then shows where it is.

If you may not start a flow, the server refuses the start and the page shows the refusal with the scope that would allow it.

## Claim and complete

On a task page, **Claim** makes you the holder. The form of the step shows the fields the step makes visible, with the editable ones open. The outcome buttons are the outcomes your scopes allow: with only `step.outcome:send_back` on a step you see only Send back, and an API request to approve answers 403.

Choosing an outcome completes the step with the values you captured and a comment, and the engine routes the instance to the next step, skips the steps whose conditions hold, and shows the result in the status line.

## Decide with others

Some steps need the decision of several people. The task is in **My tasks** of each person until that person decides, and there is no Claim. The tracker shows who decided, what they chose and who is still to decide. While the step is open you can undo your own decision and decide again; the decisions of the others stay. See [Routing](routing.md).

## Talk about it

The conversation stands beside the sheets of a submission, or under them on a phone. Whoever may read the submission reads it and can write in it, also after the end. A comment changes nothing about the task: a decision you are making stays valid.

- **An answer.** The bubble next to an answer starts a comment about it, and the first line of what was said shows under that answer.
- **A person.** Type `@` and choose somebody. Only people who may read the comment are offered, and each one you name gets an email.
- **Only the people who decide.** An assignee, a holder of an outcome scope, or the flow owner can keep a comment to those people. The person who started the submission does not see it anywhere, and the PDF never holds it.
- **A mistake.** You can correct your own comment for 15 minutes. The first text stays readable. Nobody can delete a comment.

Home and the submissions list show how many comments are new to you, on the submissions you take part in. While a submission is back with its starter as a draft, only the starter reads and writes there; the others read it when it is submitted again.

## Send back

**Send back** returns the submission to an earlier step with a comment. The author sees the comment on the field or at the top of the form, corrects the submission and submits again. The tracker shows the step as sent back and the timeline keeps both rounds.

## Takeover, release, reassign

- **Take over** a claimed task when the step allows it (always, after the holder has been idle for the set period, or never), with a reason. The previous holder is told.
- **Release** a task you hold back to the pool, so another eligible person can claim it.
- **Reassign** a task to a person, with a reason, when you are a flow owner (`task.reassign`). The Unroutable queue uses the same action.

## Withdraw and cancel

A starter can **withdraw** their own submission with a reason, when the flow allows it. A flow owner can **cancel** a submission with a reason. Both close the instance, cancel its timers in the same transaction, tell the holder, and show in "Started by me" and the timeline. Both can be undone within the window.

## Undo

Any manual action can be undone within the flow's undo window: a claim, a completion, a send back, a takeover, a withdrawal, a cancellation, a grant change. The timeline offers **Undo** on each event you may undo, and the page shows a toast with Undo right after an action. The engine adds a compensating event; nothing is deleted.

An undo of a completed step restores the step and its holder. A side effect that already went out, such as an email the worker sent, is marked "Already sent" rather than pretended away.

Who may undo: the actor of the event, a flow owner, and for a takeover also the person it took the task from.

## Messages

Below the timeline, the task page lists each email the engine recorded for the submission with the status the worker gave it: queued, sent, or failed with the last error. A flow owner sends one again with **Send again**; the log records who did. An administrator reads what each kind of message says, with its variables and a preview, on the templates page.

## The timeline and the change feed

Each instance has a timeline: every event in order, with the actor and the time, and a toggle that adds the changes to the flow's definition and configuration in the same order. The global change feed (`/?changes=1`) shows every attributed change across flows, filtered by flow and by type. Both read the one log, so they never disagree with the status line or the tracker.

## From the terminal

The same actions are CLI commands: `coforms task list|show|claim|complete|decide|takeover|release|reassign`, `coforms instance start|edit|submit|show|timeline|withdraw|cancel|undo`, `coforms undo <event-seq>` and `coforms log`. See the [CLI reference](cli.md).
