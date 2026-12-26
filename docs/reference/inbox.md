# Inbox and notifications

What waits for the caller, what they were told, and how they want to hear of it. The full schemas are in the OpenAPI document.

## Read the inbox

`GET /api/v1/inbox`

The tasks of one tab of the inbox: the tasks that the principal holds, the tasks that it may claim, or the instances that it started. An item shows one step of one instance with its state, its holder, its due time and the last activity on it, so the reader sees whether nobody has opened the task yet, who holds it, and how long it sits there. The engine authorizes every item: a task appears only when the principal is a target of its step, its holder, or the starter.

Parameters: `tab`.

## Read what the caller was told

`GET /api/v1/notifications`

The notifications of the caller, newest first. They are a read of the log: the messages that the events carry for this person, and the answers to their own requests. A notification about a request that the caller may no longer read is absent, and so is a kind that they turned off in the product.

Parameters: `unread`, `kind`, `before`, `limit`.

## Count the unread notifications of the caller

`GET /api/v1/notifications/count`



## Mark notifications as read

`POST /api/v1/notifications/read`

Mark some notifications by `ids`, or everything up to a position of the log with `through`. A mark never moves back and never runs ahead of the log. It is a personal mark, not an event: it changes nothing for anybody else. The open pages of the caller hear of it.

## Read how the caller wants to hear of each kind

`GET /api/v1/me/preferences`



## Change how the caller wants to hear of some kinds

`PUT /api/v1/me/preferences`

The kinds that the body leaves out stay as they are. The change is an attributed `config.setting.changed@1` on the log, and the worker sends no email that the person turned off: the message gets the status `suppressed`.

## Read the agents of the caller

`GET /api/v1/me/agents`

Every agent that the caller made a key for, the newest first, with the ones that ended. An agent does not read this list.

## Make a key for an agent

`POST /api/v1/me/agents`

The agent acts for the caller, and only within what the key allows and the caller may do at that moment. The answer holds the key once; the server keeps a hash of it. Making a key is an attributed `config.agent.changed@1` on the log, without the key and its hash.

## End an agent of the caller

`DELETE /api/v1/me/agents/{agentId}`

Its key stops at once, and what it did stays on the log. An agent that ended already stays as it is.

Parameters: `agentId` (required).

## Read what an agent of the caller did

`GET /api/v1/me/agents/{agentId}/activity`

What the agent did, newest first, in the words of the audit log. Each entry says only what the caller may read of its request now.

Parameters: `agentId` (required), `before`, `limit`.

## Read when the caller is away and who stands in

`GET /api/v1/me/absences`

The absences of the caller, the newest period first, and the ones that run now or later in which the caller stands in for somebody. A day is a day in the time zone of the installation. An agent reads the ones that are about a form of its key, and changes none.

## Name a stand-in for a period

`POST /api/v1/me/absences`

An attributed `config.absence.changed@1` on the log. While the period runs, the stand-in has the open and the new tasks that wait for the caller by name, with the answers that the caller may give there and with nothing else of theirs. They act in their own name, and each event names both people.

## Find a person who could stand in

`GET /api/v1/me/absences/people`

A person who may not read the directory still names a colleague. It answers at most ten names, for two letters or more, of the people who have signed in here, and never the caller.

Parameters: `q` (required).

## Change an absence that is not over

`PATCH /api/v1/me/absences/{absenceId}`

What the body leaves out stays. The first day of an absence that runs stays too.

Parameters: `absenceId` (required).

## End an absence now

`DELETE /api/v1/me/absences/{absenceId}`

The stand-in loses the tasks at once, and what they decided stands. An absence that has not begun never runs. The log keeps both.

Parameters: `absenceId` (required).

## The inbox as rows of the request list

`GET /api/v1/inbox/requests`

One page of one tab, each row a `Submission` with what the caller may do with it, and the count of every tab. The filters, the order and the pages are those of `listInstances`; the nearest due time comes first. The counts are of the rows that match the filters.

Parameters: `tab`, `flow`, `step`, `state`, `holder`, `starter`, `q`, `sort`, `limit`, `cursor`, `order`, `assignee`, `dueFrom`, `dueTo`, `updatedFrom`, `updatedTo`, `fields`.
