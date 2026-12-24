# 0024: Connectors reach no private address unless the installation names it

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | SE-6, SE-7, ID-7, I8, ADR 0015, ADR 0016 |

## Context

A holder of `org.connectors` chooses the URL of an HTTP connector, and the server calls it. The server stands inside a network: beside its database, other containers, an administration page of a router, and the metadata service of a cloud that hands out credentials. The person who writes a URL often may not reach those. On a demo server everyone can act as the administrator, so there anyone could.

## Decision

The installation says where a call may go, and the log cannot change it.

- A call to a loopback, private, link-local, shared, multicast or metadata address is refused, in IPv4, in IPv6 and in the IPv6 forms that carry an IPv4 address. Its outcome says that the address is private.
- The check reads the address that the connection uses, after the name is resolved. A name that points inside, or that changes its answer between two lookups, does not pass.
- No redirect is followed, as before.
- `connectors.privateHosts` allows host names, addresses and CIDR ranges. The origin of a secret that a connector uses is allowed too, because the installation wrote it (ADR 0015).
- A SQL connector is not checked: its whole URL is a secret of the installation.
- A demo server makes no connector call, and refuses a change of a connector with the code `demo-connectors`.

## Alternatives

- **Check the URL when the connector is saved.** Rejected as the only check. A name can point somewhere else a minute later.
- **Leave it to a firewall.** Rejected. A small installation has none between two containers.
- **Allow private addresses and warn.** Rejected. The people who would read the warning are not the people at risk.

## Consequences

- Constraint: an installation whose connectors call another container or an internal host without a secret must name it once in `connectors.privateHosts`.
- Harder: the executor uses `node:http`, because `fetch` does not take a resolver.
