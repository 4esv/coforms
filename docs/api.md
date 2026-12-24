# API reference

<!-- description: The CoForms HTTP API under /api/v1, described by one OpenAPI document: the operation append, the log, flows and drafts, dry runs, instances, timelines, the inbox, the Unroutable queue, teams, the directory, sessions, and the realtime channel. -->

The HTTP API is the one public surface of the engine. The web interface, the CLI and every integration use it, through a client generated from the OpenAPI document `api/openapi.yaml`. The path prefix is `/api/v1`. The interface at the site root and the API are served by the same process.

## Authentication

Browsers sign in through `GET /api/v1/auth/login`, which sends the visitor to the identity provider and back to the same location; the session is a server-side cookie with a CSRF token. Clients and the CLI send a bearer token from the identity provider in the `Authorization` header. `GET /api/v1/session` answers the signed-in principal, and `GET /api/v1/auth/cli` tells a CLI which provider and client to use for its device sign-in.

Every read and every write is authorized in the engine from the caller's grants. A refusal answers `403` with the reason and the scope that would allow it.

## Writes

Every change is one operation appended to the log:

```http
POST /api/v1/operations
Content-Type: application/json

{ "id": "0b9d…", "type": "step.claimed@1", "at": 1730800000000, "payload": { "instanceId": "…", "expectedVersion": 3 } }
```

The client chooses the operation ID, and a retry with the same ID does not grow the log. The server resolves the intent through the engine (routing, authorization, validation) and answers `201` with the event it appended. An operation it cannot read answers `400`, a missing scope or CSRF token `403`, and a refusal by the engine, such as a stale version or an invalid value, `409`.

A body holds at most 1 MiB (`413`), and a definition at most 200 steps and 2,000 fields. The time of an operation is never ahead of the server: a later one is recorded as now.

## Reads

| Path | Answers |
|---|---|
| `GET /api/v1/log?after=&flow=&instance=&limit=` | The events the caller may read, in log order. The cursor `after` serves polling. |
| `GET /api/v1/state` | The state rebuilt from the log, for tools. |
| `GET /api/v1/flows` | The flows the caller may see. |
| `POST /api/v1/flows` | Creates a flow with a draft. |
| `GET /api/v1/flows/{slug}` | The published flow; `?version=n` for one version. |
| `GET /api/v1/flows/{slug}/draft` | The draft definition and its version. |
| `PUT /api/v1/flows/{slug}/draft` | Writes the draft; needs the current version. Edits to different parts merge; a change to the same path answers `409` with the conflicting paths. |
| `POST /api/v1/flows/{slug}/publish` | Publishes the draft as the next version. |
| `GET /api/v1/flows/{slug}/diff?from=&to=` | The differences between two versions, or a version and the draft. |
| `POST /api/v1/flows/{slug}/dry-run` | Runs a version or the draft against data: the route, the assignees, the preview inbox, the timers. `as` needs `org.impersonate`. |
| `GET /api/v1/flows/{slug}/grants` | The grants of the flow, as scopes. |
| `GET /api/v1/instances?flow=&step=&state=&holder=&starter=&q=&sort=&limit=&cursor=` | The submissions the caller may read, with the step, who it waits on, the age and the due time, in pages, and the count of each state. |
| `GET /api/v1/flows/{slug}/board` | Each step of a flow with the count waiting, the oldest, the median time and the number overdue, over what the caller may read. |
| `GET /api/v1/flows/{slug}/performance?from=&to=&version=` | A flow over a period: started, finished and ended each week, the time in each step split into waiting and working, sent back, taken over and late, the outcomes chosen, and the open tasks of each person. See [A form over time](acting.md#a-form-over-time). |
| `GET /api/v1/flows/{slug}/export.csv?from=&to=&version=&state=&step=&holder=&starter=&q=` | The submissions behind those numbers as CSV, a row each. |
| `GET /api/v1/instances/export.csv?flow=&step=&state=&holder=&starter=&q=` | The submission list as CSV, with the filters of the list. |
| `GET /api/v1/instances/{id}` | The instance as the current step sees it: values, signatures with their check, status line, tracker, outcomes. |
| `GET /api/v1/instances/{id}/timeline?includeChanges=1` | The timeline, with the configuration changes when asked. |
| `GET /api/v1/instances/{id}/comments` | The conversation the caller may read, and how many comments are new to them. `PUT .../comments/seen` moves their mark. Write one with a `comment.added@1` operation. |
| `GET /api/v1/instances/{id}/readers` | The people a comment may name. |
| `GET /api/v1/instances/{id}/pdf` | The instance as a PDF for the current step. |
| `GET /api/v1/instances/{id}/mail` | The emails recorded for the instance, with their status. |
| `POST /api/v1/instances/{id}/mail/{mailId}/resend` | Queues one email again. |
| `GET /api/v1/inbox?tab=` | My tasks, Available, Started by me. |
| `GET /api/v1/unroutable` | The Unroutable queue. |
| `GET /api/v1/timeline?flow=&type=&kind=&order=&before=&limit=` | The global change feed. `order=desc&limit=50` reads the newest entries; `before` is the last `seq` of a page. |
| `GET /api/v1/teams` | The teams and their members. |
| `GET`, `POST /api/v1/admin/users`, `GET /api/v1/admin/groups` | The built-in directory. |
| `POST /api/v1/admin/users/{id}/deprovision` | Disables a directory user and returns their tasks to the pool. |
| `GET /api/v1/admin/templates` | The email templates. |

## Realtime

| Path | Answers |
|---|---|
| `GET /api/v1/realtime` (WebSocket) | The channel: a handshake that agrees the protocol version, subscriptions to an instance or a flow, change and presence messages, and a reload request when the interface is outdated. |
| `GET /api/v1/realtime/events?instance=&flow=` (Server-Sent Events) | The same changes as a stream, for a client that cannot open a WebSocket. |

The message schema is `schemas/realtime/v1.json`. The fallback order a client follows is in [Realtime and offline](realtime-offline.md).

## Event types

Every event type carries a version suffix (`step.claimed@1`). The types the interface needs have a schema under `schemas/events/`. The engine never rewrites an event; a changed shape gets a new type version, and an upcaster converts old events when the engine reads them.

## Versioning

The API is versioned by its path prefix and the OpenAPI document. A breaking change to it increments the minor version before 1.0.0 and the major version after, and the changelog lists it under Breaking with migration steps. The generated client in the interface is regenerated from the document in the same change (`make client`), so the interface cannot drift from the contract.

## The document

The full OpenAPI document is in the repository: [`api/openapi.yaml`](https://github.com/4esv/coforms/blob/main/api/openapi.yaml). It is the source of the generated client, and every operation above is described there with its parameters, bodies and answers.
