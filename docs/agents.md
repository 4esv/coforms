# Use it from an agent

<!-- description: Let an AI agent work with CoForms through the API or the command line: an account of its own, the rights it needs and no more, a dry run before it sends anything, and what the server refuses. -->

An agent uses CoForms the way a program does: through the [HTTP API](api.md) or the [`coforms` command](cli.md), signed in as an account. Every right it has comes from a grant, and every action it takes stands in the log under its name. CoForms has no MCP server.

## What to give it

| It should | Grant on the form |
|---|---|
| find requests, say where they stand, and comment on them | `instance.read` |
| ask where a request would go, without sending one | `flow.dryrun` |
| start and submit requests of its own | `instance.start` |
| read the form | `flow.read` |

Leave out `step.outcome:<name>` and the agent cannot decide. The scope alone is not enough either: only the people that a step names can act on it, or somebody that an owner of the form gives it to. So an agent that has no task cannot approve, whatever it is told to do.

An agent that starts a request is its requester. The steps that go to the manager of the requester need the account to have a manager in the directory. Without one, the request has [no assignee](routing.md#no-assignee) and an owner of the form gives it to somebody.

## Set it up

Make an account for the agent under **People**, and copy its id from there. Then sign in as an administrator and give it its rights on one form:

```sh
coforms grant add 4b571b5b-dafe-46de-9141-8e9721d4dff0 \
  flow.read,flow.dryrun,instance.read,instance.start flow:travel-authorization
```

Where the agent runs, sign in once as that account. The command keeps the credential and renews it:

```sh
coforms login --server https://forms.example.org \
  --username travel-assistant@example.org --password "$PASSWORD"
```

Do not give an agent the sign-in of a person. The log could then not say who acted.

## Find what is late

The commands on forms, requests and tasks take `--json` and answer with one object:

```text
$ coforms instance list --flow travel-authorization --state overdue --json
{"ok":true,"instances":[{"id":"1ad7b7f3-…","number":"REQ-1276","state":"waiting","currentStep":"manager_approval", …}]}
```

A row says who has the request (`assignees`), since when (`stepSince`) and when it was due (`dueAt`). Times are milliseconds since 1970.

## Ask before it sends

A dry run answers who a request would go to and what it would send. It runs the code of a real request, makes no request and sends nothing. It answers for the account that asks:

```text
$ coforms flow dry-run travel-authorization --data trip.json --version 2
travel-authorization version 2, as 4b571b5b-dafe-46de-9141-8e9721d4dff0
  request                starter                4b571b5b-dafe-46de-9141-8e9721d4dff0
  manager_approval       manager-of:starter     nobody (Unroutable)
  export_control_review  skipped when region != "International"
  cost_review            skipped when total <= 2000
timer: reminder at 2026-12-28T03:15:47.554Z
timer: escalation at 2026-12-30T03:15:47.554Z
```

This account has no manager yet, and the agent knows it before it sends anything. Without `--version` the answer is for the draft of the form.

[`coforms flow types`](flow-files.md#types-for-the-values) gives the fields and their types, so the agent does not have to guess what `trip.json` holds.

## Stop before it sends

`coforms instance start` makes a draft, and nothing goes out until `coforms instance submit`. Only the account that made a draft can open and submit it. When a person has to send the request, the agent writes the answers for them and the person fills in the form.

## What the server refuses

The refusals do not depend on what the agent was told. The engine checks each action, and its answer names the reason:

```text
$ coforms task claim REQ-1276
coforms: request refused: 403 step manager_approval: 4b571b5b-dafe-46de-9141-8e9721d4dff0 is not an assignee
```

A submitted request can be [withdrawn](acting.md#withdraw-or-cancel). If the answer to an operation gets lost, an agent on the API sends the same operation again with the same `id`, and the log does not grow. The command line makes a new `id` each time.

## What it reads is not an instruction

A request holds what people typed. An agent that reads requests reads text from everybody who may send one, and some of it can be written to steer the agent. Give the account only the forms it works on, and no right to decide where a person has to.

## These pages for an agent

| Address on this site | Holds |
|---|---|
| `/llms.txt` | What CoForms is, what it is not, and a link to every page of the guide as Markdown. |
| `/llms-full.txt` | The whole guide in one file. |
| `/openapi.json` | The API as one OpenAPI 3.1 document. |
| `/docs/api.md` | This guide's page on the API. Any page has its Markdown at the same address with `.md`. |
