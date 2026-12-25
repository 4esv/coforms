# 0029: A bulk action is many decisions, not one

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | VT-13, SE-2, SE-3, A1, I1, I2, I5, I8, ADR 0004, ADR 0010 |

## Context

A manager with forty small requests answered them one page at a time. The people who waited had no way to ask for attention except a mail that no log saw.

## Decision

**Each request stands alone.** `POST /api/v1/bulk` takes one intent and up to 100 requests, and sends each one down the path of `POST /api/v1/operations`. The engine authorizes, decides and appends each, and each has its own result. One refusal undoes nothing of the others, because the others were right.

**One request is whole.** To approve a task that nobody holds takes a claim and a completion. The engine decides the completion on the log as the claim would leave it, and both land in one transaction or neither does (I2). A form that needs an answer first refuses the approval and leaves no claim behind.

**The action has an id.** The id of each operation comes from the id of the action and the request, so a repeated action finds what it did (I1).

**What the person saw counts.** The list answers its position on the log. With it, a request that somebody acted on since then is refused (I5). A comment does not count.

**No oracle.** A request that the caller may not read gives the same answer as one that does not exist (I8).

**A reminder is an event.** `task.reminded@1` sends the reminder email that a timer sends, in the name of a person and with their words. The requester and a holder of `task.reassign` may send one, once in four hours for each step. It changes no version and no timer, so nobody's view gets stale.

## Alternatives

- **All or nothing.** Rejected. One request that a colleague answered a second ago would stop ninety-nine others (A1).
- **A loop in the interface.** Rejected. A closed page would leave half of it undone and nobody would know which half, and the CLI would need its own.

## Consequences

- An answer of `200` can hold refusals, so a client reads each result.
- There is no bulk rejection. A rejection needs a reason that belongs to one request.
