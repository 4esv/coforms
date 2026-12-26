# Operations and the log

Every change is one operation: append it, and read the log that it stands in. The full schemas are in the OpenAPI document.

## Append one operation to the log

`POST /api/v1/operations`

The engine applies the operation idempotently by its client-created ID and appends the event it records. A client may post an intent instead of a resolved operation. A start intent (`StartIntent`) names the flow and the values it collected and creates a private draft on the request form; a draft edit (`DraftEditIntent`, `draft.edited@1`) names the draft and the values the starter changed; a submit intent (`SubmitIntent`, `instance.submitted@1`) names the draft, the version the starter read and the values the request form captured, and the server validates the request form, routes the instance and records the task-assigned emails through the engine; a completion intent (`CompletionIntent`) names the instance, the version it read, the outcome it chose and the values it captured. A decision intent (`DecisionIntent`, `step.decided@1`) records the decision of one decider of a group step; the server appends a `step.decided@1`, or the `step.completed@1` that closes the step. A claim (`step.claimed@1`) names the instance and the version it read as `expectedVersion`; the server applies it through the engine and records no `expectedVersion` on the log. A send-back intent (`SendBackIntent`, `step.sent-back@1`) names the instance, the earlier step it returns the task to, the required comment and the version it read; the server resolves it through the engine and records the revision on the log. A withdraw intent (`WithdrawIntent`, `instance.withdrawn@1`) names the instance, the reason and the version the starter read; a cancel intent (`CancelIntent`, `instance.cancelled@1`) does the same for a principal with `instance.cancel`, and its reason is required; an undo intent (`UndoIntent`, `instance.undone@1`) names the instance and the version the closer read; a takeover intent (`TakeoverIntent`, `step.taken-over@1`) names the instance, the required reason and the version the assignee read, and the server measures the step's idle period from the claim on the log on its own clock; an undo of an action (`UndoActionIntent`, `event.undone@1`) names the instance, the seq of the event it undoes, the reason and the version it read, and the engine undoes the latest action only, within the flow's undo period, by its actor or a flow owner, and never past the flow's final step; a release (`ReleaseIntent`, `task.released@1`) returns the task the holder holds, or any task for a flow owner with `task.reassign`, to the pool, and a reassign (`ReassignIntent`, `task.reassigned@1`) gives any task to a principal with a reason, for a flow owner only. The server resolves the route, the transition, the assignees, the version stamp and the authorization through the engine before it appends. The intents are told apart by `type` and by their payload shape. The server refuses a stale close view before it calls the engine, because a withdraw or a cancel closes a task that is open now. A `config.grant.changed@1` operation is the one configuration event this path serves: its payload names `principal`, `scopes` and `resource`, and the server authorizes `org.grants` on `org` or `flow.grant` on the resource before it appends the grant with the client's ID and time, so a retry with the same ID appends nothing; with `change: revoked` the same operation removes the named scopes of the principal on the resource and nothing else. A `config.team.changed@1` intent (`TeamIntent`) creates a team, adds a member or removes one, for a principal with `org.teams` on `org`. A `config.connector.changed@1` intent (`ConnectorIntent`) configures or removes a connector, for a principal with `org.connectors` on `org`. A comment (`CommentIntent`, `comment.added@1`) and its correction (`CommentCorrectionIntent`, `comment.corrected@1`) carry no version, because a comment is no action on a step. A raw start, a raw completion, a raw send back, a raw close or undo, any other configuration event or any other operation is refused. The appended event keeps the client's ID and time. An agent prepares a decision (`PreparedIntent`, `task.prepared@1`) and never makes one; the person that it is for can set it aside (`PreparedDismissal`, `task.prepared-dismissed@1`).

## Read the append-only log

`GET /api/v1/log`

The single sequence of all events, in one global order, as the signed-in principal may read it: the events of the instances it may read (its own, the ones it is assigned to, the flows it holds `instance.read` on; a draft stays private to its starter), the configuration changes of the flows it holds `instance.timeline` on, and every event with `org.grants` on `org`. An event leaves out the values, the signatures, the comments and the side effects that the read of the instance hides from the principal. `instance` keeps one instance's events and `limit` the newest ones.

Parameters: `instance`, `limit`, `after`, `flow`.

## Read the state rebuilt from the log

`GET /api/v1/state`

The derived state is rebuilt from the log, so it is reproducible from the same sequence of events. It is the organization's: the read needs `org.grants` on `org`.

## Read the global change feed

`GET /api/v1/timeline`

The change feed of VT-6: the log in one global order, filterable by flow slug and by event type. It requires `instance.timeline` on the named flow or `org.grants` on the organization, so an administrator or a flow owner reads it and a requester without the scope answers 403. An entry carries its actor, the flow when the event names one, the step and the comment when the payload carries them, and the operation, time and outcome of a connector call. The entries of a submission that was never sent show to its starter alone. Without `limit` it answers every entry; a page reads the newest ones with `order=desc` and `limit`, and goes on with `before`.

Parameters: `flow`, `type`, `kind`, `order`, `before`, `limit`.

## Apply one action to many requests

`POST /api/v1/bulk`

One intent on up to 100 requests. Each request goes through the path of `POST /api/v1/operations` on its own, one after the other: the engine authorizes it, decides it and answers for it alone, so a refusal undoes nothing of the others. The answer is `200` also when every request was refused; read `ok` of each. A request that the caller may not read answers `404`, as one that does not exist. The same `id` sent again finds what it did and does nothing twice.
