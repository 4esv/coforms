# 0015: Keep connector secrets in the installation configuration

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | SE-6, I3, I7, I13 |

## Context

A connector needs a secret to reach the other system. Its definition is configuration on the append-only log (I14), which many people read and which is never edited. A person with `org.connectors` chooses the URL of a connector. Whoever chooses where a secret is sent can read it.

## Decision

The log holds the name of a secret; the installation configuration (file or environment) holds its value and the one origin that may receive it. The executor sends a secret to that origin only.

## Alternatives

- Store the secret encrypted on the log or in the database. Rejected: an administrator of connectors could point a stored secret at their own server, a log entry cannot be removed, and a key to manage is added.
- Let the API accept a secret and never return it. Rejected: the same redirect problem, and the API becomes a place secrets pass through.

## Consequences

No API answer, event or backup of the store holds a secret. The operator of the installation, not a connector administrator, adds or rotates one and restarts the server and the worker. A new secret needs file or environment access.
