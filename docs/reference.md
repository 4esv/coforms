# API reference

Every operation of the HTTP API, written from its [OpenAPI document](https://github.com/4esv/coforms/blob/main/api/openapi.yaml). [Use the API](https://coforms.aesv.io/docs/api.md) shows how to sign in and send a request.

## Operations and the log

Every change is one operation: append it, and read the log that it stands in.

- `POST /api/v1/operations`: Append one operation to the log
- `GET /api/v1/log`: Read the append-only log
- `GET /api/v1/state`: Read the state rebuilt from the log
- `GET /api/v1/timeline`: Read the global change feed
- `POST /api/v1/bulk`: Apply one action to many requests

## Requests

Find requests, and read one with its answers, history, comments, files, email and PDF.

- `GET /api/v1/instances`: List the submissions the caller may read
- `GET /api/v1/instances/export.csv`: Export the submission list as CSV
- `GET /api/v1/instances/{instanceId}`: Read an instance as a step sees it
- `GET /api/v1/instances/{instanceId}/pdf`: Render an instance as a PDF for a step
- `GET /api/v1/instances/{instanceId}/timeline`: Read an instance's timeline
- `GET /api/v1/instances/{instanceId}/comments`: Read the conversation on an instance
- `PUT /api/v1/instances/{instanceId}/comments/seen`: Record how far the reader has read the conversation
- `GET /api/v1/instances/{instanceId}/readers`: Read who may read an instance
- `GET /api/v1/instances/{instanceId}/mail`: Read the messages of an instance with their delivery status
- `POST /api/v1/instances/{instanceId}/mail/{mailId}/resend`: Send one message of an instance again
- `GET /api/v1/instances/{instanceId}/calls`: Read what an instance sent to other systems
- `POST /api/v1/instances/{instanceId}/calls/{callId}/retry`: Send a failed call again
- `GET /api/v1/unroutable`: Read the Unroutable queue
- `GET /api/v1/search`: Find requests, forms and people
- `GET /api/v1/views`: Read the saved views of the request list
- `POST /api/v1/views`: Save a view
- `PUT /api/v1/views/{viewId}`: Replace a saved view
- `DELETE /api/v1/views/{viewId}`: Delete a saved view
- `GET /api/v1/instances/{instanceId}/files`: List the files of a request
- `GET /api/v1/instances/{instanceId}/files/{field}`: Read the file of a field
- `POST /api/v1/instances/{instanceId}/files/{field}`: Upload a file for a field

## Inbox and notifications

What waits for the caller, what they were told, and how they want to hear of it.

- `GET /api/v1/inbox`: Read the inbox
- `GET /api/v1/notifications`: Read what the caller was told
- `GET /api/v1/notifications/count`: Count the unread notifications of the caller
- `POST /api/v1/notifications/read`: Mark notifications as read
- `GET /api/v1/me/preferences`: Read how the caller wants to hear of each kind
- `PUT /api/v1/me/preferences`: Change how the caller wants to hear of some kinds
- `GET /api/v1/me/agents`: Read the agents of the caller
- `POST /api/v1/me/agents`: Make a key for an agent
- `DELETE /api/v1/me/agents/{agentId}`: End an agent of the caller
- `GET /api/v1/me/agents/{agentId}/activity`: Read what an agent of the caller did
- `GET /api/v1/me/absences`: Read when the caller is away and who stands in
- `POST /api/v1/me/absences`: Name a stand-in for a period
- `GET /api/v1/me/absences/people`: Find a person who could stand in
- `PATCH /api/v1/me/absences/{absenceId}`: Change an absence that is not over
- `DELETE /api/v1/me/absences/{absenceId}`: End an absence now
- `GET /api/v1/inbox/requests`: The inbox as rows of the request list

## Forms

Read, write, check, dry-run, publish and compare a form, which the API calls a flow.

- `GET /api/v1/flows/{slug}`: Read the published flow by slug
- `GET /api/v1/flows/{slug}/diff`: Read the difference between two points of a flow's history
- `GET /api/v1/flows/{slug}/grants`: Read a flow's grants
- `GET /api/v1/flows`: List the flows
- `POST /api/v1/flows`: Create a flow
- `PUT /api/v1/flows/{slug}/title`: Rename a flow
- `GET /api/v1/flows/{slug}/draft`: Read the draft definition
- `PUT /api/v1/flows/{slug}/draft`: Write the draft definition
- `POST /api/v1/flows/{slug}/dry-run`: Run a version or the draft of a flow as a dry run
- `POST /api/v1/flows/{slug}/check`: Check a definition without saving it
- `POST /api/v1/flows/{slug}/publish`: Publish the draft

## Reports and exports

How long requests take and where they wait, as JSON and as CSV.

- `GET /api/v1/flows/{slug}/board`: Read where the submissions of one flow stand
- `GET /api/v1/flows/{slug}/performance`: Read how one flow performs over a period
- `GET /api/v1/flows/{slug}/export.csv`: Export the submissions of one flow as CSV
- `GET /api/v1/reports/overview`: How the work of all forms goes
- `GET /api/v1/reports/overview.csv`: The report as CSV

## People, access and audit

The directory, the teams, who may do what, the audit log and every email.

- `GET /api/v1/teams`: List the teams and their members
- `GET /api/v1/admin/users`: List the directory users
- `POST /api/v1/admin/users`: Create a directory user
- `GET /api/v1/admin/templates`: List the email templates with their variables and a preview
- `GET /api/v1/admin/groups`: List the directory groups
- `POST /api/v1/admin/users/{id}/deprovision`: Deprovision a directory user
- `GET /api/v1/admin/agents`: Read the agents of everybody
- `DELETE /api/v1/admin/agents/{agentId}`: End an agent of somebody
- `GET /api/v1/admin/mail`: What became of every email
- `POST /api/v1/admin/mail/{mailId}/resend`: Send one email again
- `GET /api/v1/admin/access`: What one person may do on one form, and why
- `GET /api/v1/admin/users/{id}/deactivation`: What happens to the work of a person who leaves
- `GET /api/v1/admin/absences`: Read when people are away and who stands in
- `POST /api/v1/admin/absences`: Name a stand-in for another person
- `PATCH /api/v1/admin/absences/{absenceId}`: Change an absence that is not over
- `DELETE /api/v1/admin/absences/{absenceId}`: End an absence now
- `GET /api/v1/admin/roles`: Read the roles, who holds them and where
- `GET /api/v1/admin/audit`: Read the audit log
- `GET /api/v1/admin/audit.csv`: Export the audit log as CSV

## Connections

The other systems that forms read from and send to.

- `GET /api/v1/connectors`: List the connectors
- `POST /api/v1/connectors/{connector}/operations/{operation}/try`: Run one read and show its answer

## Sign-in and session

How a browser, a terminal and a demo visitor sign in, and who the caller is.

- `GET /api/v1/auth/login`: Start a sign-in
- `GET /api/v1/auth/options`: How a person signs in to this installation
- `GET /api/v1/auth/callback`: Finish a sign-in
- `POST /api/v1/auth/demo`: Become one of the demo people
- `POST /api/v1/auth/demo/key`: Give the key of a demo server
- `POST /api/v1/auth/logout`: End the session
- `GET /api/v1/auth/cli`: Describe the device sign-in of the CLI
- `GET /api/v1/session`: Read the signed-in principal

## Realtime

The channel that says when something changed, as WebSocket and as Server-Sent Events.

- `GET /api/v1/realtime`: The realtime channel (WebSocket)
- `GET /api/v1/realtime/events`: Stream the changes of one instance, one flow or yourself (Server-Sent Events)
