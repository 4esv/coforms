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

## The inbox as rows of the request list

`GET /api/v1/inbox/requests`

One page of one tab, each row a `Submission` with what the caller may do with it, and the count of every tab. The filters, the order and the pages are those of `listInstances`; the nearest due time comes first. The counts are of the rows that match the filters.

Parameters: `tab`, `flow`, `step`, `state`, `holder`, `starter`, `q`, `sort`, `limit`, `cursor`, `order`, `assignee`, `dueFrom`, `dueTo`, `updatedFrom`, `updatedTo`, `fields`.
