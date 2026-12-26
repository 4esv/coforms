# Forms

Read, write, check, dry-run, publish and compare a form, which the API calls a flow. The full schemas are in the OpenAPI document.

## Read the published flow by slug

`GET /api/v1/flows/{slug}`

The newest published version of the flow with this slug, derived from the append-only log, or the version that `version` names, so a diff between two published versions reads both. An unknown slug or version answers 404.

Parameters: `slug` (required), `version`.

## Read the difference between two points of a flow's history

`GET /api/v1/flows/{slug}/diff`

The field-level difference from one point of the flow's history to another: two published versions, or a version and the draft. Each change carries its path, its class, the value before and after, and the author and the time of the push that made it, read from the log. A point is a published version number or `draft`. `to` absent means the draft; `from` absent means the parent of `to`: the version before a version, the newest version before the draft. A version needs a flow read scope; the draft is the working copy, so a point at the draft needs `flow.read`, `flow.edit` or `flow.build`. An unknown version answers 404.

Parameters: `slug` (required), `from`, `to`.

## Read a flow's grants

`GET /api/v1/flows/{slug}/grants`

The grants on the flow and its steps, in log order: the flow-level grants and the step-level grants under the flow. This is the administrator's view that the builder reads to show and add starters, so the read requires `flow.grant` on the flow or `org.grants` on the organization. A flow with no grants answers an empty array.

Parameters: `slug` (required).

## List the flows

`GET /api/v1/flows`

One summary per flow of the installation, which is the builder's starting point from the empty get-started page. It reuses the engine's flow state: the draft version is the version the current draft would publish as, and the published version is the newest immutable version.

## Create a flow

`POST /api/v1/flows`

Creates a flow with this slug and an empty draft. The slug names the flow in its path and in a grant resource, so a slug that exists answers 409 and creates nothing. The request requires `flow.build` on the new flow, because the first draft of a flow is structural.

## Rename a flow

`PUT /api/v1/flows/{slug}/title`

Gives a flow another title. The title is not part of the definition: the slug, the draft and the versions stay as they are, and the log records who changed it. The request needs `flow.edit` or `flow.build` on the flow. A title that the flow already has records nothing.

Parameters: `slug` (required).

## Read the draft definition

`GET /api/v1/flows/{slug}/draft`

The draft that the builder edits, with the version it is based on. The draft is the working copy of the people who may change the flow, so the read requires `flow.read`, `flow.edit` or `flow.build` on it. A flow whose draft is still empty answers 404, because a definition needs at least one step (`schemas/flow/v2.json`).

Parameters: `slug` (required).

## Write the draft definition

`PUT /api/v1/flows/{slug}/draft`

Records an edit of the draft. The write is an engine change, not a file write: the server parses the definition (`schemas/flow/v2.json`), diffs it against the current draft, classifies every change as edit-class or structural and appends the attributed operations that record it. `version` is the draft version the client based the edit on, so a stale write is refused with 409 and appends nothing, and the client re-reads and retries. `baseHash` names the draft the edit is based on, so two people editing at the same time are merged instead of blocked: a place only one side changed lands, and a place both changed differently answers 409 with the conflicting paths. A definition that the schema rejects answers 422 with every error by path, and nothing is appended.

Parameters: `slug` (required).

## Run a version or the draft of a flow as a dry run

`POST /api/v1/flows/{slug}/dry-run`

A dry run of any published version or of the draft with the given data: the route with the steps a condition skipped and their conditions, who each active step resolves to and through which target, the assignment emails of the next step as the preview inbox, and, with the simulated clock moved forward, the reminders and the escalation that step fires by then. The run writes no event and sends nothing. It needs `flow.dryrun`, `flow.edit` or `flow.build` on the flow. Running as another person needs `org.impersonate` on `org`, and the log records each such use as `dryrun.ran@1`; nothing else of a dry run is stored.

Parameters: `slug` (required).

## Check a definition without saving it

`POST /api/v1/flows/{slug}/check`

Everything that is wrong with a definition, in one answer: each problem that would refuse a save, by its path; warnings about what is valid and would not do what its author meant, such as a condition that reads an answer which may be empty; the test cases, each beside what the published version does with the same data; and the difference to the published version. It writes nothing. The slug may be one that no flow has yet. It needs `flow.edit` or `flow.build` on the flow.

Parameters: `slug` (required).

## Publish the draft

`POST /api/v1/flows/{slug}/publish`

Freezes the draft into the next immutable version with its content hash, and answers the published version. An instance stays on the version that it started on, so publishing changes no running instance. `version` names the draft version that the client publishes, so a stale version answers 409 and publishes nothing. The request needs `flow.build`, or `flow.edit` when the change since the last publication is edit-class only; the engine classifies the change and decides, so the client names no scope.

Parameters: `slug` (required).
