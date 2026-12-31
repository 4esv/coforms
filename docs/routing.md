# Who a step goes to

<!-- description: How CoForms routes a task to real, current people: target types, live resolution of groups and teams, dynamic targets, takeover policies, reminders and escalation on durable timers, and what happens when nobody can receive it. -->

A step targets people, not names. The engine resolves the targets to immutable directory IDs, records who received the task and why, and never leaves a task waiting for a person who does not exist.

## Target types

| Target | Resolves to | When |
|---|---|---|
| `user:<id>` | That person. | At task creation. |
| `group:<name>` | The members of the directory group. | Live: when a person views or claims the task. |
| `team:<name>` | The members of the team. | Live. |
| `starter` | The requester. | At task creation. |
| `field:<key>` | The person chosen in the user field `<key>` of the form. | At task creation. |
| `manager-of:starter` | The manager of the requester, from the directory. | At task creation. |

Live resolution means that a person who joins a team while a task is open sees it in their inbox at once, and no publication is needed. The instance records both the resolved assignees and the membership at the time of resolution, so the timeline can always answer "who could have claimed this, and why".

## Teams, groups and users

The built-in directory is the default: administrators create users, groups and teams in CoForms, and users sign in against the local Keycloak user store. There is no self-signup. Users with the `org.teams` scope create and maintain teams under **Groups and teams**; a team change is an attributed operation like any other.

Group membership synchronizes from the identity provider at sign-in and on a schedule. When a user is deprovisioned, every task they hold goes back to the pool and the log records it.

## Claiming and takeover

The first eligible person to claim a task holds it. Each step sets when another eligible person may take it over: always, after an idle period (the default is one hour), or never. A flow owner, who holds `task.reassign`, can give a task to somebody else at any time. [Act on work](acting.md#hand-on-or-take-over) says what each person sees.

A step that goes to one person has nobody who could take it over. For the days that this person is away, they name a [stand-in](away.md), who gets what waits for them by name.

## Where an outcome leads

An outcome completes the step and the request goes to the next one. That is also true for an outcome named `reject`, unless the step says otherwise. Set `transitions` on the step to say where an outcome leads:

```json
{
  "key": "finance",
  "targets": [{ "team": "finance" }],
  "outcomes": ["approve", "reject", "ask_director", "revise", "send_back"],
  "transitions": {
    "reject": { "end": "rejected", "comment": "required" },
    "ask_director": { "to": "director" },
    "revise": { "to": "request" }
  }
}
```

| Entry | What happens |
|---|---|
| none, or `{ "next": true }` | The next step whose skip condition is false. |
| `{ "end": "rejected" }` | The request is done at once with that result. The requester gets an email with the comment. The result is one lower-case word; `rejected` shows as a refusal, and any other word as you write it. |
| `{ "to": "<later step>" }` | That step, also when its skip condition holds. The steps between are passed over. |
| `{ "to": "<earlier step>" }` | A return for changes: it needs a comment, and the step opens again as a new revision. |

`"comment": "required"` in an entry makes the person say why. A rejection does not need the required fields of its step. `send_back` takes no entry, because the person chooses the step each time. The request form takes no `transitions`.

A push is refused when an entry names a step or an outcome that is not there, and when a request could never reach an end. `coforms flow validate` warns about a `reject` with no entry. A dry run shows where each outcome leads. See [ADR 0018](adr/0018-outcome-transitions.md).

## Several people decide

A step can need the approval of every assignee, or of a number of them. It can also ask several offices at the same time, each with its own people, condition, fields and deadline:

```json
{
  "key": "reviews",
  "label": "Reviews",
  "outcomes": ["approve", "reject", "send_back"],
  "parts": [
    { "key": "legal", "label": "Legal", "targets": [{ "team": "legal" }] },
    {
      "key": "finance",
      "label": "Finance",
      "targets": [{ "team": "finance" }],
      "skipWhen": { "<=": [{ "var": "yearly" }, 5000] }
    }
  ]
}
```

The request leaves the step when each part that applies has approved. See [Group decisions](group-decisions.md#several-offices-at-the-same-time).

## Reminders and escalation

Each step can set a reminder interval and a deadline from the task's start. Reminders go to the holder, or to the assignees while nobody holds the task, at the interval, and stop at the deadline. On a step that several people decide, each person who has not decided gets one. A part of a step can have its own interval and deadline, and has those of the step where it sets none. At the deadline the escalation notifies a person or adds targets; it never removes the current owner.

Timers are durable jobs in PostgreSQL. The engine creates and cancels them in the same transaction as the task they belong to, so a task completed before the deadline cancels its timers atomically, and a worker that stops and restarts near the deadline fires the escalation exactly once.

In a dry run the clock is simulated: "advance one day" fires the reminder and "advance three days" fires the escalation, and both show in the preview inbox. See [Build a form](builder.md#preview-and-test).

## No assignee

A task can reach nobody, because a field names a person who left, a team is empty, or the requester has no manager. It then has **no assignee** instead of waiting in silence. The owners of the form get an email and a notification, the timeline gives the reason, and the request stands in the view **No assignee** of the list, where an owner reassigns it. An escalation that adds somebody to the step gives it an assignee too. On a step with parts, one part without people is enough for this. The email names the part, and the other parts can decide meanwhile. The API, the log and the CLI call this the Unroutable queue.

## Explaining a route

A dry run prints each step with its target and the people it gives, or why it is skipped:

```text
$ coforms flow dry-run travel-authorization --data small.json
travel-authorization draft, as Eric Halvorsen
  request                starter                Eric Halvorsen
  manager_approval       manager-of:starter     Laura Jennings
  export_control_review  skipped when region != "International"
  cost_review            skipped when total <= 2500
email: assignment to Laura Jennings (manager_approval)
timer: reminder at 2026-12-27T14:04:55.089Z
timer: escalation at 2026-12-29T14:04:55.089Z
```

The builder has the same under **Preview and test**.
