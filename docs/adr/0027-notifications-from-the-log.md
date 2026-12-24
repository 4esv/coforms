# 0027: Notifications are a read of the log

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | VT-11, SE-1, SE-2, RT-1, A4, I3, I4, I8, I10, I14, ADR 0003, ADR 0019 |

## Context

The product told people things by email only. A person who works in it all day needs the same news on the page, with what is new, and a say in which news comes by email.

## Decision

**No second record.** An event already carries a message for each person that it concerns, because the outbox entries are part of it (I2). The list of notifications shows those entries, under the ids of their outbox rows. An answer to a person's own request before the last one has no message, so it comes from the event itself. So the email and the page cannot disagree about whom an event concerned, and a rebuild changes nothing.

**Authorized again when it is read (I8).** A notification says who did what on which request. When the reader may no longer read the request, the notification is absent. So is one about a comment that they may not read, and the comment of a decision shows only to its readers (ADR 0021). A request that reached nobody is the exception: the owner of the form is told, with the title of the form in place of a subject that they may not read, as in the Unroutable queue (I10).

**Read marks are personal.** `notification_marks` holds a position of the log, for "all read", and `notification_reads` single ones. They are no events, as in ADR 0019. An upgrade marks the history as read.

**The choice is configuration.** How a person hears of a kind changes what the worker sends, so it is an attributed `config.setting.changed@1` (I14). The worker asks for it when it takes a message, and an unwanted one gets the status `suppressed`. The alert about a request that reached nobody always shows in the product, so that no routing loss is silent (I10).

**One private scope on the realtime channel.** A client subscribes to `person: "me"`. The server decides who that is. The same scope says that a task of theirs changed (VT-1), so a page listens once. The message says that something changed and nothing about what.

## Alternatives

- **A table that each write fills.** Rejected. It would be a second account of who was told, and every new event type would have to remember it.
- **Unread state in the browser.** Rejected. A person who reads on a phone would find the same news on the desktop.

## Consequences

- The server folds the log once and keeps the notifications of each person in memory.
- A person who hands a task on and could read the request only through it loses the notifications about it.
- A message that an owner sends again with `resend` still follows the choice of its reader.
- Every kind has an email to turn off. The last step of a request sends one to its starter, unless the starter did it (SE-2).
