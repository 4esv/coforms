# Requests

Find requests, and read one with its answers, history, comments, files, email and PDF. The full schemas are in the OpenAPI document.

## List the submissions the caller may read

`GET /api/v1/instances`

One row for each submission that the principal may read: its starter, an assignee, or a holder of `instance.read` on the flow. The engine authorizes every row before it counts, filters or pages, so a count never tells of a submission that the principal may not read. A draft is private to its starter: it is absent unless `state` is `draft`, and then the caller reads only their own. A row holds the form values that `fields` names, and only the ones that the caller may read.

Parameters: `flow`, `step`, `state`, `holder`, `starter`, `q`, `sort`, `limit`, `cursor`, `order`, `assignee`, `dueFrom`, `dueTo`, `updatedFrom`, `updatedTo`, `fields`, `submittedFrom`, `submittedTo`, `returned`, `zone`.

## Export the submission list as CSV

`GET /api/v1/instances/export.csv`

One row for each submission that the principal may read, newest first, with its number, starter, state and dates, the times and the outcome of each step, and the form values that the principal may read: the values of the steps that the submission reached, less the fields that those steps hide. A repeating field is one cell with a line for each of its rows. Text that a spreadsheet would run as a formula starts with an apostrophe. The filters are those of `listInstances`. Without `flow` the rows are of several forms, which share no steps and no fields, so the file holds only the columns that every form has.

Parameters: `flow`, `step`, `state`, `holder`, `starter`, `q`, `assignee`, `dueFrom`, `dueTo`, `updatedFrom`, `updatedTo`, `submittedFrom`, `submittedTo`, `returned`, `zone`.

## Read an instance as a step sees it

`GET /api/v1/instances/{instanceId}`

The instance as one actor and the current step see it. The engine projects the instance from the append-only log and authorizes the read with the same rule as a write: the starter, an assignee, or a principal that holds `instance.read` on the flow. The response holds the status line, the field keys the current step makes visible and editable, the values the instance holds restricted to the visible keys, so a field the step does not make visible is absent from the response, and a principal who never had the current step reads the last step that was theirs instead, such as the request form, and the instance `version` that a client sends with a completion or a claim. The session identifies the actor.The view also carries `previousSteps`, the earlier definition keys that a send back may name, and `notes`, the notes on this instance that the actor may read. A closed instance carries `withdrawal`, `closeReason`, `closedAt`, `closedBy` and `undoUntil`, the end of the flow's undo period; `canWithdraw` and `canCancel` tell the page whether to offer the close controls, and the engine still authorizes the write.

Parameters: `instanceId` (required).

## Render an instance as a PDF for a step

`GET /api/v1/instances/{instanceId}/pdf`

The instance as a given step sees it, with the step history, as a PDF. The read is the instance read through the engine's rules: the same `mayRead` authorization answers 403 to a principal that may not read the instance, and the form holds only the fields the step makes visible and only the values the actor may read. The page holds the number, the subject and the status, who decided what and when, the signatures and the comments that everybody in the request can read, and no id, key or call. The current step is the default; `step` renders the form of another step of the pinned definition with the same rules, while the history stays the instance's. A person prints the steps they have: the request form for the starter, each step they were an assignee, a holder or a decider of, and every step with `instance.read` on the flow. The response is a PDF with a filename of the number, such as `REQ-1323.pdf`, and of the step that `step` names. A cleared or unknown instance answers 404 and an unknown step answers 404.

Parameters: `instanceId` (required), `step`.

## Read an instance's timeline

`GET /api/v1/instances/{instanceId}/timeline`

The instance's own events in log order: the instance started, the submit, the claims, the completions, the send backs and the closes, each with its actor and time. The read authorizes the instance events with `mayRead`, the same rule as the instance read. With `includeChanges` it adds the configuration changes of the instance's flow, in the same order, and only when the actor holds `instance.timeline` on that flow; without the scope the request is refused with 403, so a subscriber never sees an event it may not see. The response is `TimelineEntry[]` in the one global order of I4.

Parameters: `instanceId` (required), `includeChanges`.

## Read the conversation on an instance

`GET /api/v1/instances/{instanceId}/comments`

The comments of the instance that the reader may read, in the order of the log. Whoever may read the instance reads the conversation (`mayRead`). A comment for the people who decide is absent for everybody else, and always for the starter. A comment is written with `appendOperation`.

Parameters: `instanceId` (required).

## Record how far the reader has read the conversation

`PUT /api/v1/instances/{instanceId}/comments/seen`

Moves the reader's own mark to the comment at `seq`. The mark is personal: it changes nothing for anybody else, it never moves back, and it is not an event. A client sends it when `unseen` is not zero and the reader has the comments on the screen.

Parameters: `instanceId` (required).

## Read who may read an instance

`GET /api/v1/instances/{instanceId}/readers`

The people who may read the instance, without the reader: the ones a comment may name. The people on the submission come first. A person without a profile, or whom the directory no longer holds, is absent.

Parameters: `instanceId` (required).

## Read the messages of an instance with their delivery status

`GET /api/v1/instances/{instanceId}/mail`

The outbox rows of the instance: each message the engine recorded for it, with its effect, the status the worker recorded (queued, sending, sent, failed or suppressed), the attempts, the last error and when it was sent. The read authorizes the instance with `mayRead`, the same rule as the instance read.

Parameters: `instanceId` (required).

## Send one message of an instance again

`POST /api/v1/instances/{instanceId}/mail/{mailId}/resend`

A flow owner (`task.reassign` on the flow, or `org.grants`) sends a message again: the row is queued once more with its attempts reset, the worker delivers it, and the log records one attributed `mail.resent@1` event. The answer is the row as queued.

Parameters: `instanceId` (required), `mailId` (required).

## Read what an instance sent to other systems

`GET /api/v1/instances/{instanceId}/calls`

The connector calls that the completed steps of the instance caused, with the status the worker recorded, the attempts and the last error. A call of an undone action that never ran is left out. The read authorizes the instance with `mayRead`.

Parameters: `instanceId` (required).

## Send a failed call again

`POST /api/v1/instances/{instanceId}/calls/{callId}/retry`

Queue a call that failed once more, with the same idempotency key and its attempts counted from zero. It requires `task.reassign` on the flow, `org.connectors` or `org.grants`, and the log records `connector.retried@1` with the actor. A call that arrived cannot be sent again.

Parameters: `instanceId` (required), `callId` (required).

## Read the Unroutable queue

`GET /api/v1/unroutable`

The open tasks whose targets resolved to nobody. The flow owner reads the queue and receives the `send-unroutable` alert that the start or the completion recorded in the same operation. The server authorizes every row against `task.reassign` on the flow or `org.grants` on the organization, so no other principal reads it.

## Find requests, forms and people

`GET /api/v1/search`

At most eight results of each kind that hold every word of `q`. A request is found by its number, its subject and the name of its requester, a form by its title and slug, a person by name and email. It searches only what the caller may read: the requests that the list would show them, the forms that they may open, and people for a holder of `org.grants` on the organization. The answer never says that something else exists.

Parameters: `q` (required), `kinds`, `limit`.

## Read the saved views of the request list

`GET /api/v1/views`

The views of the caller and the ones shared with a team of theirs, by name. A view gives no right: the list it opens shows each person what they may read.

## Save a view

`POST /api/v1/views`

An attributed `config.view.changed@1` on the log. To share it, the caller belongs to the team or holds `org.grants` on the organization.

## Replace a saved view

`PUT /api/v1/views/{viewId}`

The whole view: leave `team` out to make it private. Its owner changes it, and a holder of `org.grants` one that is shared.

Parameters: `viewId` (required).

## Delete a saved view

`DELETE /api/v1/views/{viewId}`



Parameters: `viewId` (required).

## List the files of a request

`GET /api/v1/instances/{instanceId}/files`

The files in the fields that the reader sees, over every step of the request. A field with an older bare name is absent.

Parameters: `instanceId` (required).

## Read the file of a field

`GET /api/v1/instances/{instanceId}/files/{field}`

The content, as a download. Who reads the field reads its file. With `inline` a browser shows a PDF or an image; any other type stays a download. No script runs in the answer.

Parameters: `instanceId` (required), `field` (required), `inline`.

## Upload a file for a field

`POST /api/v1/instances/{instanceId}/files/{field}`

Store the content of a file for one `file` field. The body is the bytes themselves. The caller may change the field now: they started the draft, or they have the open step. The answer is the value to put into the field with a draft edit, a submit or a completion; until then nothing changed, and a file that nothing holds is removed after a day. The server reads the type from the content.

Parameters: `instanceId` (required), `field` (required), `name` (required).
