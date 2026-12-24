# Concepts

<!-- description: The words of CoForms in one travel request: a flow and its steps, targets, submissions and tasks, scopes, versions, dry runs and the log. Read it once and every page and command makes sense. -->

This page follows one travel request. The interface, the API and the CLI use the same words.

## A flow has steps

<img src="assets/sheets-flow.svg" alt="The travel request as three sheets: 1 Request, white, for the person who starts it. 2 Manager, yellow, for the manager of that person. 3 Finance, pink, for the finance team, skipped up to 400." width="440" height="178">

A **flow** is a form and the way it goes. It is one JSON document with a list of steps, and it has a **slug**, here `travel-request`, that names it in every address and command.

A **step** has a form, the people it goes to, and the buttons they can choose from. The first step is the request: the person who starts it fills it in. Each later step can show the fields of earlier ones and add its own.

Paper forms with carbon copies had a colour for each office. Each step here has one too, and keeps it in the builder, on the submission and on the board. Yellow is always the second step.

A step can be skipped by a condition, as finance is up to 400. It can also have reminders, a deadline, and a rule for when somebody else may take it over. [Several people](group-decisions.md) can have to decide on it.

## A step has targets

A **target** says who a step goes to: a person, a directory group, a team, the person who started it, that person's manager, or the person named in a field of the form.

Groups and teams are looked up **live**: whoever is in the team when a person opens or claims the task. The other targets are looked up **once**, when the step begins, and the submission keeps the answer. If nobody is found, the submission goes to the **Unroutable** queue, where a flow owner gives it to a person.

## A submission moves through the flow

<img src="assets/sheets-submission.svg" alt="One submission of the travel request: Yusuf Karaca sent it and Marcus Adeyemi approved it, so both sheets have a tick. The third sheet, Finance, is open and waits for Beatriz Navarro or Rosalind Pike." width="440" height="178">

A **submission** is one request that somebody sent. The API and the CLI call it an **instance**. Until it is sent it is a draft that only its author can read. Then it stands at one step at a time.

The open step is a **task**. One person **claims** it, fills in the fields of the step and chooses an **outcome**, such as approve or send back. In the browser one press on the outcome does both. The submission then goes on to the next step that is not skipped, or back to the step the person named.

The page of a submission shows its number, the sheets with who did what, and a **timeline** with every event in order.

## Scopes say who may do what

What a person may do comes from **grants** alone. A grant gives a **principal** (a user, a group or a team) a set of **scopes** on a **resource**. A resource is the organization (`org`), a flow (`flow:travel-request`) or a step of a flow (`flow:travel-request/step:finance`).

| Scope | Allows |
|---|---|
| `instance.start` | Start a submission of the flow. |
| `instance.read`, `instance.timeline` | Read instances and their timelines, with the configuration changes. |
| `step.outcome:<name>` | Choose that outcome on that step, such as `step.outcome:approve`. |
| `instance.cancel` | Cancel a submission of the flow. No preset includes it. |
| `flow.grant` | Add and remove grants on the flow. |
| `task.reassign` | Reassign and release tasks of the flow, and act on its Unroutable queue. Holders of it are the flow owners. |
| `flow.edit` | Edit labels, help text, option lists and email copy of the flow. |
| `flow.build` | Any change to the flow, including structure. |
| `flow.dryrun` | Run the flow as a dry run. |
| `org.grants` | Manage grants. Administrators hold it on `org`. |
| `org.teams` | Create and maintain teams. |
| `org.connectors` | Configure connectors. See [Connectors](connectors.md). |
| `org.impersonate` | Run a dry run as another person. Each use is logged. |

A target of a step may claim its tasks. Which outcomes the holder may choose comes from the `step.outcome:` scopes, so reviewers and approvers can share one step. The interface shows **presets** such as "Approver" that expand to scopes when a grant is made; the engine stores only scopes.

## A version never changes

Editing changes the **draft** of a flow. **Publishing** freezes the draft as the next **version**, with a hash of its content. A submission stays on the version it started on, however many come after it.

The draft also has a **file form** that is the same byte for byte for the same flow. `coforms flow pull` writes it and `coforms flow push` applies a changed file to the draft. So a developer keeps the flow in a repository while a coordinator edits it in the browser.

## A dry run sends nothing

A **dry run** answers what would happen to some data: the route, who each step goes to, the emails, and the reminders as a simulated clock moves on. It runs the code that a real submission runs. It stores nothing and sends nothing.

## The log holds everything

Every change is one **operation**: an ID that the client chose, a type such as `step.claimed@1`, the person, the time, and the data. The server appends it to one log, in one order. The submissions, the inbox, the grants and the board are all read from that log, and `coforms admin rebuild` makes them again from it.

Two things follow. An undo adds an event and deletes nothing, so the timeline shows both. And a client that sends an operation twice, because the first answer got lost, changes nothing the second time.

## Where to look

| Page | Shows |
|---|---|
| Home (`/`) | What needs you now, what you started, your drafts. `/?inbox=1` has the same as three lists. |
| Forms (`/?forms=1`) | The flows you may start, edit or read, each with its steps. |
| Submissions (`/?submissions=1`) | Every submission you may read, as a list or as [the board](board.md) of one flow. |
| A flow (`/?flow=<slug>`) | The request form of its published version. |
| A submission (`/?flow=<slug>&instance=<id>`) | The route as one sheet for each step, the form and the outcomes on the open one, the conversation, the history. |
| The builder (`/?flow=<slug>&builder=1`) | The draft, its sharing, its dry run, its versions. |
| Activity (`/?changes=1`) | The global change feed as sentences, newest first, by form and by kind. |
| Activity, Reaches nobody (`/?queue=1`) | The Unroutable queue: the tasks nobody can receive. |
| People, with groups (`/?users=1`, `/?groups=1`) | The directory: each person's title, teams and open tasks. |
| People, Teams (`/?teams=1`) | The teams and their members; a holder of `org.teams` maintains them. |
| Activity, Emails (`/?templates=1`) | The email templates with their variables and a preview, for an administrator. |
