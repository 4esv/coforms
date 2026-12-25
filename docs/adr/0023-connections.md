# 0023: A webhook and a chat message are connectors, and a secret can sign or be an address

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | SE-6, SE-7, FM-6, I3, I7, I8, I13, ADR 0003, ADR 0015, ADR 0024 |

## Context

People first ask for two things: post an approved request to an address of theirs, and tell a chat channel about it. The connector model could call an HTTP API but not write a sentence, link to the submission, sign a request, or keep a chat webhook's address off the log.

## Decision

Both are ordinary HTTP connectors that the interface fills in. No new kind, table or event for sending. The model grows by four small parts:

- **A text.** The condition language gets `cat` of JSON Logic. An answer that is missing directly inside a `cat` is empty. Everywhere else a missing value still throws.
- **The facts of the submission.** `context` holds its id, number, form, outcome and link beside the step and the user. The engine writes the link as `coforms:/?...`, because it does not know where the installation stands (I6). The executor puts the public URL in its place, so a link stays right after a move.
- **Two more kinds of secret value.** `signingKey` signs each request with HMAC-SHA-256 over the time and the body. `path` is the secret part of an address. Both obey ADR 0015: the installation holds them, for one origin.
- **What an operation takes.** An optional list of parameter names, so the builder asks for the right values.

A person who builds forms reads the names of connectors, their operations and their parameters. The address, the query, the state of the secret and the calls need `org.connectors`. A try runs a `read` only. A retry queues the same outbox row, so the idempotency key stays the same, and only a failed call can be sent again.

A call that a demo refuses is recorded once as `suppressed` and is not tried again.

## Alternatives

- **A `webhook` and a `chat` kind.** Rejected. Each would need its own validation, secrets, dry run and documentation, for the same HTTP request.
- **A template language in the message.** Rejected. `{{name}}` exists only in the builder, which writes `cat`. The engine keeps one expression language.
- **The whole chat address as the connector's URL.** Rejected. Whoever has it can post, and the log cannot forget it.
- **Take the secret on the page and write it to the server.** Rejected in ADR 0015.

## Consequences

- An administrator who is not the operator needs the operator for a secret. The page says so and shows the lines to add.
- A receiver must read the raw body to check a signature.
- A chat webhook whose secret changes is changed in the configuration, and the server and the worker restart.
