# Act on work

<!-- description: What a person does with a CoForms request: submit a form, decide, comment, return it, take over, hand on, withdraw, cancel and undo. Every action is attributed and stands in the history. -->

Every action on a request names the person who took it and the time, and stands in the history of the request. Most can be undone for a time that the form sets.

To do all of this once as other people, [try the demo](try.md).

## Find your work

<picture>
  <source srcset="assets/inbox-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/inbox-light.webp" alt="The inbox on a desktop: the requests that wait for a decision by due date, and beside them the chosen request with its answers and the decision at the bottom." width="1440" height="900">
</picture>

The **Inbox** has four lists, each with its count:

| List | Holds |
|---|---|
| Assigned to me | Everything that waits for you: what you claimed, and what you may claim because the step goes to you or to your team. |
| Unclaimed | The part of it that went to several people and that nobody has claimed. |
| Returned to me | Your requests that somebody returned for changes. |
| Waiting on others | What you submitted and who has it now. |

The requests stand by due date, the overdue ones first. The chosen one opens beside the list, and after a decision the next one follows. `j` and `k` move, `a` approves, `r` returns for changes and `x` rejects.

**Requests** lists everything you may read, also what is done. See [Lists and reports](board.md).

## Submit a request

<picture>
  <source srcset="assets/new-request-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/new-request-light.webp" alt="A new travel request on a desktop: the form in sections, what happens next beside it, and how many required answers are left." width="1440" height="900">
</picture>

Press **New request** and choose a form. The page shows the steps that follow and who gets them. Each answer is saved on your device at once and then on the server, and only you can read it until you submit. **Review and submit** shows every answer, what is still missing and who gets it next.

You find what you began under **Drafts**, on every device where you sign in. If you may not start a form, the page says so and names who can let you.

## Decide

<picture>
  <source srcset="assets/request-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/request-light.webp" alt="A purchase on a desktop: the answers with a table of line items and their total, and beside them each step with who approved it, who it waits for and that it is a day overdue." width="1440" height="900">
</picture>

Open the request. The answers stand in the middle, and **Overview**, **Comments**, **Activity** and **Files** beside them. If it waits for you, the decision stays at the bottom, also on a phone. Fill in what your step asks for, add a comment if you want one, and press a button. One press claims the task and records your decision. The page then says where the request went, offers **Undo**, and names the next one that waits for you.

Some outcomes need a comment. Some lead elsewhere than to the next step: a rejection can end the request, and its page then says who rejected it, on which step and why. See [Where an outcome leads](routing.md#where-an-outcome-leads).

If you want the task now and will decide later, press **Claim**. The others then see that you have it.

Some steps ask several people. Nobody claims them, and each person decides once. When several offices decide at the same time, the buttons say for which one you decide. See [Group decisions](group-decisions.md).

## When an agent prepared it

An [agent](agents.md) of yours can propose a decision. It stands above the buttons as **Prepared by Desk helper, for you**, with its reasons. **Use this** fills in your decision, and you still press the button. **Set aside** removes it. An agent cannot decide.

## Sign

A step can ask for your signature. Draw it with a finger or type your name. It is recorded when you press the button of the step, with your account, the time and what you signed. See [Signatures](forms.md#signatures).

## Talk about it

**Comments** holds the conversation. Whoever may read the request can read it and write in it, also after the end. A comment changes nothing about the task, so a decision somebody is making stays valid.

- **About an answer.** The bubble next to an answer starts a comment about it.
- **To a person.** Type `@` and choose somebody. The list offers only people who may read the comment, and the person you name is told.
- **Only for the people who handle it.** Somebody who acts on the request, or an owner of the form, can keep a comment to those people. The requester does not see it anywhere, and the PDF does not hold it.
- **A mistake.** You can correct your own comment for 15 minutes. The first text stays readable. Nobody can delete a comment.

While a request is back with its requester, only that person reads and writes there. The others read it when it is submitted again.

## Return for changes

**Return for changes** asks for a comment and the step to return to. When it goes back to the request form, the requester finds it under **Returned to me** with the comment, corrects it and submits it again. Until then only that person can read it. The history keeps both rounds.

## Hand on, or take over

- **Release task** gives back a task that you claimed.
- **Reassign** is for an owner of the form, a person who holds `task.reassign`. It needs a reason. It is also the way out for a request [without an assignee](routing.md#no-assignee).
- **Take over** is for a colleague who may act on the same step. The step says when: always, after the holder has been idle for a time, or never. It needs a reason, and the holder gets an email.

A step that goes to one person waits while that person is on leave, unless they name a [stand-in](away.md) for that time.

**Send reminder** tells the people that a request waits for. The requester and an owner of the form may, once in four hours for each step.

These are in the menu at the top of the request.

## Withdraw or cancel

The requester can **withdraw** a request. A person who holds `instance.cancel` on the form can **cancel** it. A cancellation needs a reason, and a withdrawal can have one. Both end the request and stop its reminders. If somebody held the task, that person gets an email.

## Undo

You can undo the latest action on a request while the undo time of the form runs, unless the final step is done. **Undo** stands beside the message after you act, and later in **Activity**. It adds an event and deletes nothing, so the history shows both. An email that went out stays out.

| Action | Who may undo it |
|---|---|
| claim, release, decision, return, reassign | the person who did it, or a flow owner |
| takeover | the same, and the person it took the task from |
| withdraw, cancel | the person who did it |

Access that you gave is not undone this way. Remove it on the Permissions tab of the form, or under Roles and access.

## Read what happened

**Activity** on a request has the timeline, the audit log with every event in order, and each email as queued, sent or failed, with **Send again** for those who may. The audit log can include the changes to the form itself.

**Audit log** in the navigation shows the same for the whole organization, to an administrator: who did what, on what and when, with filters and a CSV file.

## What an email says

The subject line says what is needed, the number and the subject of the request, and the day it is due: "Approval needed: REQ-1323 Records Specialist, due Jan 2". The email then says who asks or who acted, quotes what that person wrote, gives the facts, and has one button and the same address as text. At the end it says why you get it and links to your preferences, where you choose which kinds you want. Every time is in the time zone of the organization.

An email holds two things from the form. One is the subject of the request, as you see it in the product. The other is the answers that the form names in [`emailFields`](flow-files.md), such as a total, and only the ones that your steps show you. All other answers stay in the product. An administrator sees every kind of email with a preview under **Email**, **Templates**. The templates read these variables:

| Variable | Is |
|---|---|
| `form`, `number`, `subject` | The title of the form, the number of the request, and what it is about. |
| `starter` | Who submitted it. |
| `step` | The step that the message is about. |
| `actor` | Who returned it, took it over, closed it or undid it. |
| `comment`, `reason` | What that person wrote. |
| `due` | When the step is due, in the time zone of the organization. |
| `answers` | What the step may answer, such as Approve or Return for changes. |
| `fields` | The answers that the form names in `emailFields`. |
| `result`, `outcome` | How the request ended, and what the last person chose. |
| `undone` | The action that somebody undid. |
| `person`, `standIn`, `from`, `until`, `note`, `requests` | In the emails about an absence: who is away, who stands in, the days, the note, and the requests that wait or that were decided. |
| `link` | The page of the request. |

## Choose what reaches you

The bell counts what is new. **Preferences**, **Notifications** says for each kind whether it shows in CoForms, comes by email, or both.

## From a terminal

`coforms task` and `coforms instance` do the same. See the [CLI](cli.md#tasks).
