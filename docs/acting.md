# Act on work

<!-- description: What a person does with a CoForms submission: send a form, decide, comment, send back, take over, hand on, withdraw, cancel and undo. Every action is attributed and stands in the history of the submission. -->

Every action on a submission names the person who took it and the time, and stands in the history of the submission. Most can be undone for a time that the form sets.

To do all of this once as other people, [try the demo](try.md).

## Find your work

**Home** shows what needs you now, what you started with one small sheet for each step, and your drafts. A line names the form, who sent it, the step and when it is due, and says how many comments are new to you.

The same work as three lists is at `/?inbox=1`:

| Tab | Lists |
|---|---|
| My tasks | The tasks you hold, and the decisions that wait for you beside other people. |
| Available | The tasks you may take, because a step goes to you or to your team. |
| Started by me | What you sent, and where it stands. |

**Submissions** lists everything you may read, also what is done. See [The board](board.md).

## Send a form

Open **Forms** and choose one. The page names the steps and who they are for before you fill it in, and the button at the end names the next step, for example "Send to Manager".

Each answer is saved on your device at once and then on the server. Until you send the form, only you can read it. If an answer is missing or wrong, the page says which one and takes you to it. If you may not start the form, the page says so and names the scope you need.

## Decide

<picture>
  <source srcset="assets/task-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/task-light.webp" alt="A travel request as the finance officer sees it on a desktop. The request and the manager sheets are done, and the finance sheet is open with the values of the form." width="1360" height="860">
</picture>

Open the submission. The finished steps are closed sheets that you can open, and the step that waits is open, with the answers it shows you and the fields it asks you for. The buttons under it are the outcomes you may choose. Fill in the fields, add a comment if you want one, and press a button. One press takes the task and records your decision. The page then says where the submission went, offers **Undo**, and names the next task that waits for you.

Some outcomes need a comment. Some lead elsewhere than to the next step: a rejection can end the submission, and its page then says who rejected it, on which step and why. See [Where an outcome leads](routing.md#where-an-outcome-leads).

If you want the task now and will decide later, press **Claim**. The others then see that you have it.

Some steps ask several people. Nobody claims them, and each person decides once. See [Group decisions](group-decisions.md).

## Sign

A step can ask for your signature. Draw it with a finger or type your name. It is recorded when you press the button of the step, with your account, the time and what you signed. See [Signatures](forms.md#signatures).

## Talk about it

The conversation stands beside the sheets of a submission, or under them on a phone. Whoever may read the submission can read it and write in it, also after the end. A comment changes nothing about the task, so a decision somebody is making stays valid.

- **About an answer.** The bubble next to an answer starts a comment about it.
- **To a person.** Type `@` and choose somebody. The list offers only people who may read the comment, and the person you name gets an email.
- **Only for the people who decide.** Somebody who acts on the submission, or a flow owner, can keep a comment to those people. The person who sent the submission does not see it anywhere, and the PDF does not hold it.
- **A mistake.** You can correct your own comment for 15 minutes. The first text stays readable. Nobody can delete a comment.

While a submission is back with the person who sent it, only that person reads and writes there. The others read it when it is sent again.

## Send back

**Send back** asks for a comment and the step to return to. From the request form, the person who sent it finds the submission on Home under **Needs you** as "Sent back to you", with the comment on it, corrects it and sends it again. Until then only that person can read it. The history keeps both rounds.

## Hand on, or take over

- **Release it to the others** gives back a task that you claimed.
- **Give it to someone else** is for a flow owner, a person who holds `task.reassign`. It needs a reason. It is also the way out for a task that [reached nobody](routing.md#the-unroutable-queue).
- **Take over** is for a colleague who may act on the same step. The step says when: always, after the holder has been idle for a time, or never. It needs a reason, and the holder gets an email.

The first two are in the menu **More actions** at the top of the submission.

## Withdraw or cancel

The person who sent a submission can **withdraw** it. A person who holds `instance.cancel` on the form can **cancel** it. A cancellation needs a reason, and a withdrawal can have one. Both end the submission and stop its reminders. If somebody held the task, that person gets an email.

## Undo

You can undo the latest action on a submission while the undo time of the form runs, unless the final step is done. Undo stands beside the message after you act, and later in the **History** of the submission. It adds an event and deletes nothing, so the history shows both. An email that went out stays out: the history marks it "Already sent".

| Action | Who may undo it |
|---|---|
| claim, release, decision, send back, reassign | the person who did it, or a flow owner |
| takeover | the same, and the person it took the task from |
| withdraw, cancel | the person who did it |

A permission that you gave is not undone this way. Remove it in the builder.

## Read what happened

**History** on a submission holds every event in order. **Include configuration changes** adds what changed in the form itself. **Messages** lists each email of the submission as queued, sent or failed, and a flow owner can press **Send again**.

**Activity** shows the changes of all forms in sentences, the newest first, by form and by kind. **Event types** shows the type and the position of each entry, for a developer.

## What an email says

The subject line says what is needed, the number and the subject of the request, and the day it is due: "Approval needed: REQ-1323 Records Specialist, due Jan 2". The email then says who asks or who acted, quotes what that person wrote, gives the facts, and has one button and the same address as text. At the end it says why you get it and links to your preferences, where you choose which kinds you want. Every time is in the time zone of the organization.

An email holds two things from the form. One is the subject of the request, as you see it in the product. The other is the answers that the form names in [`emailFields`](flow-files.md), such as a total, and only the ones that your steps show you. All other answers stay in the product. An administrator sees every kind of email with a preview on the **Emails** tab of Activity. The templates read these variables:

| Variable | Is |
|---|---|
| `form`, `number`, `subject` | The title of the form, the number of the submission, and what it is about. |
| `starter` | Who sent it. |
| `step` | The step that the message is about. |
| `actor` | Who sent it back, took it over, closed it or undid it. |
| `comment`, `reason` | What that person wrote. |
| `due` | When the step is due, in the time zone of the organization. |
| `answers` | What the step may answer, such as Approve or Return for changes. |
| `fields` | The answers that the form names in `emailFields`. |
| `result`, `outcome` | How the request ended, and what the last person chose. |
| `undone` | The action that somebody undid. |
| `link` | The page of the submission. |

## From a terminal

`coforms task` and `coforms instance` do the same. See the [CLI](cli.md#tasks).
