# People, access and audit

The directory, the teams, who may do what, the audit log and every email. The full schemas are in the OpenAPI document.

## List the teams and their members

`GET /api/v1/teams`

The teams that `org.teams` holders created and maintain, with the members they hold now. They are a projection of the `config.team.changed@1` events on the log. Any signed-in principal may read them, because a step target names a team by its name. A team is changed by posting a `TeamIntent` to `/operations`.

## List the directory users

`GET /api/v1/admin/users`

The users of the built-in directory with the status of each one, so an administrator sees whom an installation holds before it federates. The read requires `org.grants` on `org`, the organization-administration scope of `MVP.md` 5.6, because the directory is an administrator surface.

## Create a directory user

`POST /api/v1/admin/users`

Creates the user in the local directory through the identity provider's admin API with the dedicated service account, because coforms stores no credentials. With `sendInvite: false` the user is enabled and email-verified with a generated strong temporary password and no required action, so the password signs the user in immediately; the password appears once in the `CreatedUser` response, and the server logs it never. `sendInvite: true` answers 409 `mail-not-configured` because the mail transport is not configured in this slice, and then nothing is created. There is no self-signup. The request requires `org.grants` on `org`.

## List the email templates with their variables and a preview

`GET /api/v1/admin/templates`

One template per event type that names (task assigned, sent back, taken over, withdrawn or cancelled, undone, reminder, escalation, unroutable), each with the variables it reads and a preview rendered from a sample. `send-reassigned` is the assignment that somebody gave to the reader. The read requires `org.grants` on `org`. An email holds the subject of the request as its reader sees it, and the answers that the form names in `emailFields`.

## List the directory groups

`GET /api/v1/admin/groups`

The groups of the built-in directory and the members each one holds. The group id is the principal that a `group` target and a grant to a group name, so the administrator reads who a group task reaches before it is published. The read requires `org.grants` on `org`, the organization-administration scope of `MVP.md` 5.6, because the directory is an administrator surface.

## Deprovision a directory user

`POST /api/v1/admin/users/{id}/deprovision`

Deprovisions one user. The server disables the account in the identity provider, so it signs in no more, and the engine releases every task the person holds through one `task.released@1` per task with the reason "<user> was deprovisioned", so each task returns to the pool, the timeline says why and a flow owner may undo the release like any manual one; one `user.deprovisioned@1` records the account and the released tasks. From then on a `user`, `field`, `starter` or `manager-of` target that names the person resolves to nobody and its task goes to the Unroutable queue with the owner alert. The request requires `org.grants` on `org`. A second deprovision of the same account appends nothing and says so. The last administrator stays: one who holds `org.grants` on `org` must remain.

Parameters: `id` (required).

## Read the agents of everybody

`GET /api/v1/admin/agents`

Every agent of the organization, for a holder of `org.grants` on the organization. What one did is in the audit log (`readAudit` with `agent`).

## End an agent of somebody

`DELETE /api/v1/admin/agents/{agentId}`

As `endAgent`, for a holder of `org.grants` on the organization. The log names the administrator who ended it.

Parameters: `agentId` (required).

## What became of every email

`GET /api/v1/admin/mail`

The messages across the requests, the newest first. It needs `org.grants` on `org`, or `task.reassign` on a form for the messages of that form. A row says nothing of what the message or the request holds.

Parameters: `status`, `template`, `flow`, `request`, `q`, `from`, `to`, `before`, `limit`.

## Send one email again

`POST /api/v1/admin/mail/{mailId}/resend`

Queue a message that was sent, failed or suppressed once more, with an attributed `mail.resent@1` event.

Parameters: `mailId` (required).

## What one person may do on one form, and why

`GET /api/v1/admin/access`

Each right on the form and each outcome of its newest published version, with the grants that give it and through whom the person holds them. It asks the rule that every write asks. Another person than the caller needs `org.grants` on `org`.

Parameters: `person` (required), `flow` (required).

## What happens to the work of a person who leaves

`GET /api/v1/admin/users/{id}/deactivation`

The answer of `deprovisionUser` before it happens, with nothing written: the tasks that go back, the ones that nobody else could take, and the forms, teams and people that depend on the person. It needs `org.grants` on `org`.

Parameters: `id` (required).

## Read when people are away and who stands in

`GET /api/v1/admin/absences`

The absences of everybody, or of one person, the newest period first. It needs `org.grants` on the organization.

Parameters: `person`.

## Name a stand-in for another person

`POST /api/v1/admin/absences`

The same change as `createOwnAbsence`, made by a holder of `org.grants` for somebody who cannot make it, with a reason.

## Change an absence that is not over

`PATCH /api/v1/admin/absences/{absenceId}`

What the body leaves out stays. The first day of an absence that runs stays too.

Parameters: `absenceId` (required).

## End an absence now

`DELETE /api/v1/admin/absences/{absenceId}`

The stand-in loses the tasks at once, and what they decided stands. An absence that has not begun never runs. The log keeps both.

Parameters: `absenceId` (required).

## Read the roles, who holds them and where

`GET /api/v1/admin/roles`

A role is a name for a set of scopes, read back from the grants. It decides nothing: the scopes of each holder stand beside it. The last role, `custom`, gathers the grants that match no other.

## Read the audit log

`GET /api/v1/admin/audit`

Who did what, on what and when, newest first. A change of configuration has the state before and after it, and a change of a form has each field that changed. It is a read of the log for a holder of `org.grants` on the organization. It leaves out the drafts that somebody else never sent and what only the people who decide on a request of the caller may read.

Parameters: `actor`, `type`, `kind`, `target`, `q`, `from`, `to`, `before`, `limit`, `agent`.

## Export the audit log as CSV

`GET /api/v1/admin/audit.csv`

Every entry that the filters keep, one row each, newest first. Text that a spreadsheet would run as a formula starts with an apostrophe.

Parameters: `actor`, `type`, `kind`, `target`, `q`, `from`, `to`, `before`, `agent`.
