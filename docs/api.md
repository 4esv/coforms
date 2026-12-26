# API

The HTTP API is the one public surface of the engine. The web interface, the CLI and every integration use it, through a client generated from the OpenAPI document `api/openapi.yaml`. The path prefix is `/api/v1`. The interface at the site root and the API are served by the same process.

## Authentication

Browsers sign in through `GET /api/v1/auth/login`, which sends the visitor to the identity provider and back to the same location; the session is a server-side cookie with a CSRF token. Clients and the CLI send a bearer token from the identity provider in the `Authorization` header. `GET /api/v1/session` answers the signed-in principal, and `GET /api/v1/auth/cli` tells a CLI which provider and client to use for its device sign-in.

Every read and every write is authorized in the engine from the caller's grants. A refusal answers `403` with the reason and the scope that would allow it.

### With the key of an agent

A program that works for one person uses the key of an [agent](https://coforms.aesv.io/docs/agents.md): `Authorization: Bearer cfa_...`. `GET /api/v1/session` then answers the person, and `agent` with the name of the agent, what it may do (`may`), its forms (`flows`) and its end (`expiresAt`). Each event that it makes has the person as `actor` and the agent as `via`.

A call that the key does not allow answers `403` with `code: "agent-refused"`, the reason, and what the key may do in `may`. A key that ended, or that nobody made, answers `401`. A request of a form that the key is not for answers `404`, as one that does not exist. More changes in a minute than the installation allows answer `429` with `Retry-After`.

A key has no realtime channel. Read again, or follow `GET /api/v1/notifications`.

## Start and send a request

This program sends a travel request on a [demo server](https://coforms.aesv.io/docs/demo.md) and prints `waiting manager_approval 240`. Node 26 runs it as it is: `node submit.ts`. A demo with a key wants it in `COFORMS_DEMO_KEY`.

```ts
const server = 'http://localhost:8080'

// On a demo server, choosing a person gives the token. Elsewhere it is an
// access token of the identity provider.
const signIn = await fetch(`${server}/api/v1/auth/demo`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ principal: 'Christopher Dunn', key: process.env.COFORMS_DEMO_KEY }),
})
const token = signIn.headers.getSetCookie()[0].split(/[=;]/)[1]
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }

const read = async (path: string) => (await fetch(`${server}/api/v1${path}`, { headers })).json()
const me = (await read('/session')).principal.id

async function post(type: string, payload: object) {
  const body = JSON.stringify({ id: crypto.randomUUID(), type, at: Date.now(), actor: me, payload })
  const response = await fetch(`${server}/api/v1/operations`, { method: 'POST', headers, body })
  if (!response.ok) throw new Error(`${response.status} ${(await response.json()).error}`)
  return response.json()
}

const instanceId = crypto.randomUUID()
const values = {
  trip: 'Regional teaching conference',
  department: 'Electrical Engineering',
  destination: 'Leeds',
  region: 'In state',
  departs: '2027-02-01',
  returns: '2027-02-02',
  purpose: 'Present the results of the new laboratory course',
  airfare: 120,
  lodging: 90,
  meals: 30,
  registration: 0,
  total: 240,
  payment: 'Reimbursement',
  fund_type: 'Department operating budget',
  cost_center: '4120-01',
}
await post('instance.started@1', { flow: 'travel-authorization', instanceId, values })
await post('instance.submitted@1', { instanceId, version: 0, values: {} })

const { status, values: held } = await read(`/instances/${instanceId}`)
console.log(status.state, status.currentStep, held.total)
```

[`coforms flow types`](https://coforms.aesv.io/docs/flow-files.md#types-for-the-values) writes the types of `values`.

## Numbers and subjects

Each request has a number, such as `REQ-1042`, and a subject, such as `Travel to Leeds`. A list, a request and an inbox item answer both. Where a path, the `instance` query or the payload of an operation takes an id, it takes the number too: `GET /api/v1/instances/REQ-1042`. Answers hold the id.

The `title` of a [flow definition](https://coforms.aesv.io/docs/flow-files.md) makes the subject from the answers. The subject holds only what the caller may read, so two people can see two subjects ([ADR 0026](https://coforms.aesv.io/docs/adr/0026-request-number-and-subject.md)).

## Writes

Every change is one operation that the server appends to the log. `type` names what you want, and the engine decides the rest: who may do it, whether the values are valid, where the request goes.

| Type | Payload |
|---|---|
| `instance.started@1` | `flow`, `instanceId`, `values` |
| `draft.edited@1` | `instanceId`, `values` |
| `instance.submitted@1` | `instanceId`, `version`, `values` |
| `step.claimed@1` | `instanceId`, `expectedVersion` |
| `step.completed@1` | `instanceId`, `version`, `outcome`, `values` |
| `step.decided@1` | `instanceId`, `version`, `outcome`, `comment`, and `part` on a step with [parts](https://coforms.aesv.io/docs/group-decisions.md#several-offices-at-the-same-time) |
| `step.sent-back@1` | `instanceId`, `version`, `to`, `comment`, `part` |
| `task.reminded@1` | `instanceId`, `comment` |
| `task.prepared@1` | `instanceId`, `version`, `outcome`, `because`, `comment`, `values`, `part`; only with the key of an agent |
| `task.prepared-dismissed@1` | `instanceId`, `prepared` |
| `file.redacted@1` | `instanceId`, `field`, `reason` |

`step.taken-over@1`, `task.released@1`, `task.reassigned@1`, `event.undone@1`, `comment.added@1` and the others have their payload in [`schemas/events/`](https://github.com/4esv/coforms/tree/main/schemas/events) and in the OpenAPI document. A [connector](https://coforms.aesv.io/docs/connectors.md) and a grant are operations too.

You choose the `id` of the operation. If an answer gets lost, send the same operation again: the server answers with the event it already has, and the log does not grow. `version` is the version of the request you read, so nobody acts on an old view.

The answer is the event. A refusal has an `error` with the reason: `400` when the operation cannot be read, `403` when a scope is missing, and `409` when the view is stale or the form is not valid, for example `step request: total must be a number (FM-4)`.

### Prepare a decision

An agent that may `prepare` proposes an outcome to its person. It changes no step, holder or version:

```json
{
  "type": "task.prepared@1",
  "payload": {
    "instanceId": "REQ-1042",
    "version": 3,
    "outcome": "approve",
    "comment": "Within the limit of the program.",
    "because": [{ "field": "total" }, { "text": "The vendor is active." }]
  }
}
```

The outcome, the comment and the `values` must be ones that the person could send now, and the answer says why when they are not. The request then answers `prepared` to the people who can take the task: who prepared what, the reasons, and `outdated` with `changedFields` when an answer changed since. The newest one of each agent counts.

When the person decides for more than one part of the step, name the `part`. `myParts` of the request lists theirs, each with the outcomes that they may choose, and `standsFor` when the decision is that of a person who is away. The proposal is there for the people of that part, until the part has its decision.

When the person uses it, their `step.completed@1`, `step.decided@1` or `step.sent-back@1` names it with `prepared: { "id": "..." }`. The server adds `changed`, which says whether the person changed it.

A body holds at most 1 MiB (`413`), and a definition at most 200 steps and 2,000 fields. The time of an operation is never ahead of the server: a later one is recorded as now.

### Attach a file

Upload the bytes for one field, then put the answer into the field like any other value:

```sh
curl -X POST --data-binary @quote.pdf -H "Authorization: Bearer $TOKEN" \
  "$SERVER/api/v1/instances/REQ-1042/files/quotations?name=quote.pdf"
# {"id":"6f1c…","name":"quote.pdf","size":48213,"type":"application/pdf","sha256":"9b1d…"}
```

Send that object as `values.quotations` of a draft edit, a submit or a completion. The server refuses a file that was not uploaded for this field of this request. `415` says that the type is not taken, and `413` that the file is too large.

### Many requests at once

`POST /api/v1/bulk` applies one intent to up to 100 requests:

```json
{ "id": "0199-a1", "requests": ["REQ-1042", "REQ-1043"], "intent": { "type": "approve" }, "seq": 812 }
```

The intents are `claim`, `release`, `approve`, `reassign` (with `to` and `reason`) and `remind`. The answer is `200` with a result for each request, because each one is decided alone. With `seq`, the position that the list answered, a request that somebody changed after you read it answers `409`. Send the same `id` again after a lost answer.

## Reads

| Path | Answers |
|---|---|
| `GET /api/v1/log?after=&flow=&instance=&limit=` | The events the caller may read, in log order. The cursor `after` serves polling. |
| `GET /api/v1/state` | The state rebuilt from the log, for tools. |
| `GET /api/v1/flows` | The flows the caller may see. `mayStart` says whether they may start a request on it. |
| `POST /api/v1/flows` | Creates a flow with a draft. |
| `GET /api/v1/flows/{slug}` | The published flow; `?version=n` for one version. |
| `GET /api/v1/flows/{slug}/draft` | The draft definition and its version. |
| `PUT /api/v1/flows/{slug}/draft` | Writes the draft; needs the current version. Edits to different parts merge; a change to the same path answers `409` with the conflicting paths. |
| `PUT /api/v1/flows/{slug}/title` | Gives the form another title. |
| `POST /api/v1/flows/{slug}/publish` | Publishes the draft as the next version. |
| `GET /api/v1/flows/{slug}/diff?from=&to=` | The differences between two versions, or a version and the draft. |
| `POST /api/v1/flows/{slug}/dry-run` | Runs a version or the draft against data: the route, the assignees, the preview inbox, the timers, and in `refused` what a submit of the same data would refuse, by field. `as` needs `org.impersonate`. |
| `POST /api/v1/flows/{slug}/check` | Checks a `definition`, and `cases` when you send some, and saves nothing: every problem and warning with its path, the result of each case, the changes against the published version, and which permission a save would need. |
| `GET /api/v1/flows/{slug}/grants` | The grants of the flow, as scopes. |
| `GET /api/v1/instances?flow=&step=&state=&assignee=&holder=&starter=&q=&dueFrom=&dueTo=&updatedFrom=&updatedTo=&submittedFrom=&submittedTo=&returned=&zone=&fields=&sort=&order=&limit=&cursor=` | The requests the caller may read, with the step, who it waits on, the age and the due time, in pages, and the count of each state. `state` takes several with commas. `sort` takes every column, and `field:<key>` with a `flow`. `fields` adds answers of that form to each row. A range takes days, also `today+7` and `today-30`, in the time zone `zone`. |
| `GET /api/v1/flows/{slug}/board` | Each step of a flow with the count waiting, the oldest, the median time and the number overdue, over what the caller may read. |
| `GET /api/v1/flows/{slug}/performance?from=&to=&version=` | A flow over a period: started, finished and ended each week, the time in each step split into waiting and working, returned, taken over and late, the outcomes chosen, and the open tasks of each person. See [Reports](https://coforms.aesv.io/docs/board.md#reports). |
| `GET /api/v1/reports/overview?from=&to=&previousFrom=&previousTo=&flow=` | The same over every form: the numbers of a period and of the one before it, each form, each week, the slowest steps and the open work of each person. `overview.csv` has a line for each form. |
| `GET /api/v1/flows/{slug}/export.csv?from=&to=&version=&state=&step=&holder=&starter=&q=` | The requests behind those numbers as CSV, a row each. |
| `GET /api/v1/instances/export.csv?flow=&step=&state=&holder=&starter=&q=` | The request list as CSV, with the filters of the list. |
| `GET /api/v1/search?q=&kinds=&limit=` | Requests by number, subject and requester, forms by title, and people for a caller who may read the directory: at most eight of each, only what the caller may read. |
| `GET /api/v1/instances/{id}` | The instance as the current step sees it: values, signatures with their check, status line, tracker, outcomes. |
| `GET /api/v1/instances/{id}/timeline?includeChanges=1` | The timeline, with the configuration changes when asked. |
| `GET /api/v1/instances/{id}/comments` | The conversation the caller may read, and how many comments are new to them. `PUT .../comments/seen` moves their mark. Write one with a `comment.added@1` operation. |
| `GET /api/v1/instances/{id}/readers` | The people a comment may name. |
| `GET /api/v1/instances/{id}/files` | The files in the fields that the caller sees. `GET .../files/{field}` answers the content as a download, and with `inline=true` a PDF or an image to show. |
| `GET /api/v1/instances/{id}/pdf` | The instance as a PDF for the current step. |
| `GET /api/v1/instances/{id}/mail` | The emails recorded for the instance, with their status. |
| `POST /api/v1/instances/{id}/mail/{mailId}/resend` | Queues one email again. |
| `GET /api/v1/inbox?tab=` | The tasks of the caller: `my`, `available` and `started`. |
| `GET /api/v1/inbox/requests?tab=` | The same work as rows of the request list, with the filters, the order and the pages of `GET /api/v1/instances`, the outcomes that the caller may choose, whether a claim comes first and whether the form still needs an answer. `counts` has every tab: `assigned`, `available`, `returned` and `started`. `assigned` is everything that waits for the caller: what they hold, what they may claim and what came back to them. It is the number of `GET /api/v1/instances?assignee=me` and of `inbox` in the session. |
| `GET /api/v1/notifications?unread=&kind=&before=&limit=` | What the caller was told, newest first, and the unread count. `GET /api/v1/notifications/count` answers the count alone. |
| `POST /api/v1/notifications/read` | Marks some as read with `ids`, or all up to a position of the log with `through`. |
| `GET`, `PUT /api/v1/me/preferences` | How the caller hears of each kind: in the product, by email, or both. |
| `GET`, `POST /api/v1/me/absences`, `PATCH`, `DELETE /api/v1/me/absences/{id}` | When the caller is away and who [stands in](https://coforms.aesv.io/docs/away.md), and for whom the caller stands in. An administrator has the same for everybody under `/api/v1/admin/absences`. |
| `GET`, `POST /api/v1/views`, `PUT`, `DELETE /api/v1/views/{id}` | Saved views of the request list: a name, filters, columns, an order and the height of the rows, private or shared with a team. |
| `GET`, `POST /api/v1/me/agents`, `DELETE /api/v1/me/agents/{id}` | The agents of the caller, a new one with its key, and the end of one. `GET .../{id}/activity` lists what it did. Not for the key of an agent. |
| `GET /api/v1/admin/agents`, `DELETE /api/v1/admin/agents/{id}` | The agents of everybody, for a holder of `org.grants`. |
| `GET /api/v1/unroutable` | The Unroutable queue: the requests without an assignee. |
| `GET /api/v1/timeline?flow=&type=&kind=&order=&before=&limit=` | The global change feed. `order=desc&limit=50` reads the newest entries; `before` is the last `seq` of a page. |
| `GET /api/v1/teams` | The teams and their members. |
| `GET`, `POST /api/v1/admin/users`, `GET /api/v1/admin/groups` | The built-in directory. |
| `POST /api/v1/admin/users/{id}/deprovision` | Disables a directory user and returns their tasks to the pool. |
| `GET /api/v1/admin/roles` | The roles that the grants amount to, with who holds each one and where. |
| `GET /api/v1/admin/audit?actor=&agent=&type=&kind=&target=&q=&from=&to=&before=&limit=` | The audit log, newest first: who did what, on what, when, and what it was before and after. `GET /api/v1/admin/audit.csv` exports it with the same filters. |
| `GET /api/v1/admin/mail?status=&template=&flow=&request=&q=&from=&to=&before=&limit=` | What became of every email, the newest first: for an administrator, or for the owner of a form and the email of that form. `POST .../{mailId}/resend` sends one again. |
| `GET /api/v1/admin/access?person=&flow=` | What one person may do on one form, and the grant that each right comes from. Everybody may ask about `me`. |
| `GET /api/v1/admin/users/{id}/deactivation` | What a deprovision of that person would do: the tasks that go back, the ones that nobody else could take, and the drafts, forms, teams and people that depend on them. |
| `GET /api/v1/admin/templates` | The email templates. |

## Realtime

| Path | Answers |
|---|---|
| `GET /api/v1/realtime` (WebSocket) | The channel: a handshake that agrees the protocol version, subscriptions to an instance, a flow or your own notifications, change and presence messages, and a reload request when the interface is outdated. |
| `GET /api/v1/realtime/events?instance=&flow=&person=me` (Server-Sent Events) | The same changes as a stream, for a client that cannot open a WebSocket. |

A subscription to `person: "me"` says when the notifications of the caller changed, for an event that concerns them and for a mark that they set on another page. Read `/api/v1/notifications` again then.

The message schema is `schemas/realtime/v1.json`. The fallback order a client follows is in [Realtime and offline](https://coforms.aesv.io/docs/realtime-offline.md).

## Event types

Every event type carries a version suffix (`step.claimed@1`). The types the interface needs have a schema under `schemas/events/`. The engine never rewrites an event; a changed shape gets a new type version, and an upcaster converts old events when the engine reads them.

## Versioning

The API is versioned by its path prefix and the OpenAPI document. A breaking change to it increments the minor version before 1.0.0 and the major version after, and the changelog lists it under Breaking with migration steps. The client that the interface uses is generated from the document with `node tools/generate-client.mjs`, and a test fails when the two differ.

## The document

The full OpenAPI document is in the repository: [`api/openapi.yaml`](https://github.com/4esv/coforms/blob/main/api/openapi.yaml). It is the source of the generated client, and every operation above is described there with its parameters, bodies and answers.
