# 0016: Run an evaluation on a demo directory in PostgreSQL

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | ID-7, ID-6, ID-4, A3, A4, I4, I8, ADR 0005, ADR 0012 |

## Context

An evaluation of CoForms needs several people, because a form is interesting only when it moves between them. With Keycloak that means a second service of about 700 MB, one generated password for each person and one sign-out for each change of person. A visitor on a phone gives up before the second step.

Every module that read people and groups called the Keycloak client directly, so nothing else could answer.

## Decision

The server reads people and groups through one interface, `server/directory.ts`. `identity.provider` chooses who answers: `keycloak`, the default, or `demo`, a directory in PostgreSQL. The demo directory holds what Keycloak would hold: people with a job title, groups, memberships and managers. It holds no domain state, so the log stays the truth and a rebuild does not touch it (I4).

A demo server signs in on the page `/sign-in` of the interface, which reads `GET /api/v1/auth/options`. It lists the people, and one press opens a normal cookie session as one of them. The same route switches between people. After that, grants, scopes and the engine decide as in any installation (I8).

Three rules keep the demo away from real data:

- A store records the first provider that used it. The server, the worker, the seed and the synchronization refuse a store of the other provider. A store from before this record that holds an event or a person counts as Keycloak's.
- `identity.demoKey` optionally closes a public address. A first visit carries the key once. A cookie then holds a proof of it.
- The session says `demo: true`, so every page can say that it is a demo.

## Alternatives

- **Keep Keycloak and sign in for the visitor.** Rejected. The memory, the start time and the second public address stay, and the server would hold passwords of people.
- **A header or a query parameter that names the person.** Rejected. It adds a second way to authenticate a request. A session row keeps one.
- **Impersonation by an administrator (`org.impersonate`).** Rejected. The log would show the administrator on every action, and the evaluation is about seeing the actions of different people.
- **Let a demo store move to Keycloak later.** Rejected. The ids on the log name people whom Keycloak does not hold.

## Consequences

- Easier: an evaluation needs PostgreSQL only, and a test can run many people without an identity provider.
- Easier: a third directory needs one module with the same functions.
- Harder: each change to the directory interface now has two implementations. The type of the interface fails the build when one lacks a function.
- Constraint: the demo directory is not a small identity provider. It gets no passwords, no invitations and no sign-up.
- Constraint: `coforms admin backup` refuses a demo store, because the file does not hold the demo people.
