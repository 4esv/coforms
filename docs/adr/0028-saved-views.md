# 0028: A saved view is configuration on the log

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | VT-12, AS-6, I4, I8, I14 |

## Context

People look at the same few lists each day: what is late, what waits for finance. The filters lived in an address, so a team passed links around and nobody knew which one was right.

## Decision

A view is a name, filters by the names of the list's parameters, columns and an order. It belongs to the person who made it and is private, or shared with one team. Other people work from a shared view, so every change is an attributed `config.view.changed@1` (I14). The views are a fold of these events (I4), as teams are, and have no table.

Its owner changes it. A holder of `org.grants` changes a shared one, because an owner can leave. To share a view with a team, a person belongs to it. A person who does not see a view gets the answer of one that does not exist (I8).

A view gives no right. The list authorizes each row for its reader, so two people can open one view and see different requests.

The server checks the filters and the order with the reader of the list itself, so a view that the list would refuse is never saved. It does not know the columns: they are words of the interface.

## Alternatives

- **In the browser.** Rejected. It cannot be shared, and it is gone on the next device.
- **Shared by a grant.** Rejected. A view carries no data, so it needs no scope of its own.

## Consequences

- The log holds the names of private views, and a holder of `org.grants` reads the log.
- A filter that a later version drops makes the view fail when it is opened, with the reason, and not when the server starts.
