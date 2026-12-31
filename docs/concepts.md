# Concepts

<!-- description: The words of CoForms in one travel request: a form and its steps, targets, requests and tasks, roles and scopes, versions, tests and the log. Read it once and every page makes sense. -->

This page follows one travel request. The interface has words for people, and the API, the CLI and the files have a few of their own. Both are here.

## A form is a flow with steps

<img src="assets/flow-steps.svg" alt="The travel request as three steps in a row: 1 Request, for the requester. 2 Manager approval, for the manager of the requester. 3 Cost review, for the payables team, skipped up to 2,000 dollars. The manager can return it for changes." width="680" height="140">

People see a **form**. The API, the CLI and the files call the same thing a **flow**: the questions and the way they go. It is one JSON document with a list of steps, and it has a **slug**, here `travel-authorization`, that names it in every address and command.

A **step** has fields, the people it goes to, and the outcomes they can choose from. The first step is the request itself: the requester fills it in. Each later step can show the fields of earlier ones and add its own.

A step can be skipped by a condition, as the cost review is up to $2,000. It can also have reminders, a due time, and a rule for when somebody else may take it over. [Several people](group-decisions.md) can have to decide on it, also from several offices at the same time.

## A step has targets

A **target** says who a step goes to: a person, a directory group, a team, the requester, the manager of the requester, or the person named in a field of the form.

Groups and teams are looked up **live**: whoever is in the team when a person opens or claims the task. The other targets are looked up **once**, when the step begins, and the request keeps the answer. If nobody is found, the request has **no assignee**, and an owner of the form gives it to a person.

## A request moves through the steps

<img src="assets/request-steps.svg" alt="One travel request: Monica Alvarez submitted it and Diane Kaplan approved it, so both steps have a tick. The third, Cost review, waits for one person of the payables team and is due tomorrow." width="440" height="172">

A **request** is one form that somebody filled in. The API and the CLI call it an **instance**. It has a number, such as `REQ-1042`, and a subject. Until it is submitted it is a **draft** that only its author can read. Then it stands at one step at a time.

The open step is a **task**. One person **claims** it, fills in the fields of the step and chooses an **outcome**, such as approve, reject or return for changes. In the browser one press on the outcome does both. The request then goes on to the next step that is not skipped, back to an earlier step, or to its end.

## Scopes say who may do what

What a person may do comes from **grants** alone. A grant gives a **principal** (a user, a group or a team) a set of **scopes** on a **resource**. A resource is the organization (`org`), a flow (`flow:travel-authorization`) or a step of a flow (`flow:travel-authorization/step:cost_review`).

| Scope | Allows |
|---|---|
| `flow.read` | Read the published form. |
| `instance.start` | Start a submission of the flow. |
| `instance.read`, `instance.timeline` | Read instances and their timelines, with the configuration changes. |
| `step.outcome:<name>` | Choose that outcome on that step, such as `step.outcome:approve`. |
| `instance.cancel` | Cancel a request of the flow. |
| `flow.grant` | Add and remove grants on the flow. |
| `task.reassign` | Reassign and release tasks of the flow, and give out the ones without an assignee. Holders of it are the flow owners. |
| `flow.edit` | Edit labels, help text, option lists and email copy of the flow. |
| `flow.build` | Any change to the flow, including structure. |
| `flow.dryrun` | Run the flow as a dry run. |
| `org.grants` | Manage grants. Administrators hold it on `org`. |
| `org.teams` | Create and maintain teams. |
| `org.connectors` | Configure connectors. See [Connectors](connectors.md). |
| `org.impersonate` | Run a dry run as another person. Each use is logged. |
| `org.redact` | Remove the content of an attached file for good. The first administrator does not hold it, and can grant it. |

A target of a step may claim its tasks. Which outcomes the holder may choose comes from the `step.outcome:` scopes, so reviewers and approvers can share one step. The interface shows **roles** such as Approver, Editor and Owner. A role expands to scopes when it is assigned; the engine stores only scopes. **Roles and access** lists who holds which role and where, and **Check access** answers what one person may do on one form, and why.

## A version never changes

Editing changes the **draft** of a form. **Publishing** freezes the draft as the next **version**, with a hash of its content. A request stays on the version it started on, however many come after it.

The draft also has a **file form** that is the same byte for byte for the same flow. `coforms flow pull` writes it and `coforms flow push` applies a changed file to the draft. So a developer keeps the flow in a repository while a coordinator edits it in the browser.

## A dry run sends nothing

A **dry run** answers what would happen to some data: the route, who each step goes to, the emails, and the reminders as a simulated clock moves on. It runs the code that a real request runs. It stores nothing and sends nothing. In the builder it is **Preview and test**.

## The log holds everything

Every change is one **operation**: an ID that the client chose, a type such as `step.claimed@1`, the person, the time, and the data. The server appends it to one log, in one order. The requests, the inbox, the grants and the reports are all read from that log, and `coforms admin rebuild` makes them again from it.

Two things follow. An undo adds an event and deletes nothing, so the timeline shows both. And a client that sends an operation twice, because the first answer got lost, changes nothing the second time.

## An agent acts for a person

A program can have a key of its own and work for one person. It is no user and has no scopes: it may do what its person may do, less what the key leaves out, and it never decides. The history names both. See [Agents](agents.md).

## Where to look

| Page | Shows |
|---|---|
| Inbox (`/inbox`) | What is assigned to you, what you may claim, what came back to you, and what you wait for, with the chosen request beside the list. |
| Requests (`/requests`) | Every request you may read, as a list or by step. See [Lists and reports](board.md). |
| A request (`/requests/REQ-1042`) | The answers, the approvals, the comments, the files and the history. |
| Drafts (`/drafts`) | What you began and did not submit, and what was returned to you. |
| New request (`/requests/new`) | The forms you may start. |
| Forms (`/forms`) | The forms you may read or edit, and the [builder](builder.md). |
| Reports (`/reports`) | How long requests take and where they wait, over all forms or for one. |
| Notifications (`/notifications`) | What you were told. **Preferences** says what reaches you here and what by email. |
| People, Groups and teams (`/people`, `/groups`) | The directory: each person's work, teams and roles. |
| Roles and access (`/access`) | Who holds which role and where. |
| Agents (`/agents`) | The [agents](agents.md) of everybody, for an administrator. Yours are under **Preferences**. |
| Connections (`/connections`) | The other systems that forms read from and send to. |
| Email (`/email`) | What became of each email, and the templates. |
| Audit log (`/audit`) | Who did what, on what and when. |

You see the pages that your roles open. Ctrl or Cmd and K finds a request, a form, a person or a page.
