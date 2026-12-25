# 0030: Roles and the audit log are reads of the grants and the log

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | AC-1, AC-3, AC-6, A8, A9, I4, I8, I14, VT-4, VT-8, ADR 0004, ADR 0021 |

## Context

An administrator asks who can approve purchases, and what somebody changed last week. The grants answer the first question in scopes, form by form. The change feed answers the second without saying what a thing was before.

## Decision

**A role is a name, not a right.** The engine knows scopes only (AC-1). `server/roles.ts` holds the names, and the read puts each principal under the roles that their scopes on a resource amount to. The scopes stand beside every holder, because the name decides nothing. A role that lies inside a larger one of the same holder is not named again. Grants that match no role are under `custom`, so nothing is hidden.

**The audit log is the log.** There is no audit table that could miss a change. The read folds the log and keeps the last state of each grant, team, connector, form, view and setting, so a change of configuration shows both sides. A form shows each part that changed, as the difference between two versions does.

**What an administrator does not read stays out.** The audit log passes the rules of the change feed: no draft that somebody else never sent (VT-4), no comment that the administrator may not read, and the note of a decision only for its readers (VT-8, ADR 0021). It never holds form values.

## Alternatives

- **Roles stored in the engine.** Rejected. Two ways to give a right would have to agree (AC-1).
- **An audit table.** Rejected. It would be a second record of what the log already proves.

## Consequences

- Both reads need `org.grants` on the organization.
- A person who holds a right through a group shows under the group.
- The first read folds the whole log. Its cost grows with the number of changes, not with their size.
