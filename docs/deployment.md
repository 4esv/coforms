# Deployment

<!-- description: Deploy CoForms with Docker Compose or on bare metal with systemd: the one container image, the configuration file with environment overrides, the COFORMS_* variables, PostgreSQL, Keycloak and SMTP, health endpoints and the first administrator. -->

CoForms ships one executable in one container image, a Compose file and two systemd units. It needs PostgreSQL for the store and the job queue, Keycloak for sign-in, and an SMTP server for email. Nothing else.

## The pieces

| Service | Role |
|---|---|
| `coforms serve` | The engine and the interface on one port. The interface at the root, the API under `/api/v1`, `/healthz` for liveness and `/readyz` for readiness. |
| `coforms worker` | Delivers the outbox through SMTP with retries and backoff, fires the due timers, and runs the scheduled directory sync. Reads the same store as the server and decides nothing on its own. |
| PostgreSQL 16 or 17 | The one store: the append-only log, the projections, the outbox, the timers, the sessions. |
| Keycloak 26 | The identity broker. The built-in user store is the default; federation with Active Directory or Entra ID is configured in Keycloak per installation. |
| SMTP | Any server. Without one the worker logs each queued side effect once and sends nothing. |

The service runs as an unprivileged user, logs to stderr, drains on SIGTERM and refuses to start on an invalid configuration.

## Docker Compose

`deploy/compose.yaml` runs the stack: `postgres`, `keycloak`, `mailpit` (a real SMTP sink for development), `server` and `worker`. The service names and the variables below are a public surface and do not change without a changelog entry.

```sh
docker build -f deploy/Dockerfile -t coforms:local .
docker compose -f deploy/compose.yaml up -d --wait
docker compose -f deploy/compose.yaml exec server \
  node dist/cli/main.js admin create --admin-email admin@example.com --admin-password 'a long password'
```

`make stack` starts the stack for development. No image is published, so build `coforms:local` with the first command above. To run another image, set `COFORMS_SERVER_IMAGE` and `COFORMS_WORKER_IMAGE`.

Open `http://localhost:8080` and sign in with that account. The browser reaches Keycloak at `http://localhost:8081` and the containers reach it at `http://keycloak:8080`, so the stack names both: `COFORMS_KEYCLOAK_PUBLIC_URL` is the issuer and the sign-in page, and `COFORMS_OIDC_ISSUER_URL` is the address the server and the worker call. For a deployment, set `COFORMS_PUBLIC_URL` and `COFORMS_KEYCLOAK_PUBLIC_URL` to the HTTPS addresses people open, and change the passwords, the client secret and the session key.

| Variable | Default | Purpose |
|---|---|---|
| `COFORMS_PUBLIC_URL` | `http://localhost:8080` | The URL people open. Sign-in returns to it. |
| `COFORMS_HTTP_PORT` | `8080` | The published port of the server. |
| `COFORMS_DATABASE_URL` | `postgres://coforms:coforms@postgres:5432/coforms` | The store. |
| `COFORMS_KEYCLOAK_URL`, `COFORMS_KEYCLOAK_REALM` | `http://localhost:8081`, `coforms-local` | The identity provider. |
| `COFORMS_KEYCLOAK_PUBLIC_URL` | `COFORMS_KEYCLOAK_URL`; `http://localhost:8081` in Compose | The Keycloak address a browser opens, when the server calls another one. |
| `COFORMS_KEYCLOAK_CLIENT_ID`, `COFORMS_KEYCLOAK_CLIENT_SECRET` | `coforms`, `coforms-dev-secret` | The confidential client of the server. |
| `COFORMS_KEYCLOAK_ADMIN_USER`, `COFORMS_KEYCLOAK_ADMIN_PASSWORD` | `admin`, `admin` | The Keycloak administrator the directory pages use. |
| `COFORMS_SMTP_URL`, `COFORMS_MAIL_FROM` | `smtp://mailpit:1025`, `coforms@localhost` | The mail transport and sender. |
| `COFORMS_SESSION_IDLE_MINUTES`, `COFORMS_SESSION_ABSOLUTE_HOURS` | `30`, `12` | The browser session limits. |
| `COFORMS_SESSION_ENCRYPTION_KEY` | written by `coforms init`; a local test key in Compose | A 32-byte key in base64 that seals stored refresh tokens. |
| `COFORMS_DIRECTORY_SYNC_SECONDS` | `300` | How often the worker synchronizes the accounts with the directory; `0` disables the schedule. |
| `COFORMS_CONNECTOR_SECRETS` | empty | The connector secrets as JSON. See [Connectors](connectors.md). |
| `COFORMS_LOG_LEVEL` | `info` | The log level. |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | `coforms`, `coforms`, `coforms`, `5432` | The PostgreSQL service. |
| `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD`, `KEYCLOAK_DB` | `admin`, `admin`, `keycloak` | The Keycloak service. |

Change every default password before the stack faces a network. [`deploy/README.md`](../deploy/README.md) lists the realm files Keycloak imports and the full variable table.

## The demo

`deploy/compose.demo.yaml` runs CoForms for an evaluation: `postgres`, `server` and `worker`, without Keycloak. The first start creates an administrator and loads the demo organization.

```sh
docker build -f deploy/Dockerfile -t coforms:local .
docker compose -f deploy/compose.demo.yaml up -d --wait
```

The sign-in page lists the demo people. One tap makes you that person, and signing out returns to the list. There is no password, so anyone who can reach the server can act as anyone. The server listens on `127.0.0.1` only.

To delete everything and start again:

```sh
docker compose -f deploy/compose.demo.yaml down --volumes
docker compose -f deploy/compose.demo.yaml up -d --wait
```

To show the demo to other people, put a reverse proxy in front of it, set `COFORMS_PUBLIC_URL`, and set `COFORMS_DEMO_KEY` to a long random value. A first visit then needs the key. Send people the link `https://demo.example.com/?key=<key>`, or let them type the key on the sign-in page. A cookie remembers a proof of it for 30 days.

| Variable | Default | Purpose |
|---|---|---|
| `COFORMS_IDENTITY_PROVIDER` | `keycloak`; `demo` in this file | Where people and groups come from. Also `identity.provider` and `--identity-provider`. |
| `COFORMS_DEMO_KEY` | none | The key a first visit needs. Also `identity.demoKey` and `--demo-key`. |

The demo directory works without Compose too. It needs an empty database:

```sh
export COFORMS_IDENTITY_PROVIDER=demo
coforms init --admin-email admin@example.com --no-serve
coforms seed demo
coforms serve
```

A database belongs to the first identity provider that used it. The server refuses to start with the other one, so a demo cannot become an installation. `coforms admin backup` does not hold the demo people; copy a demo with `pg_dump`.

## Bare metal

Install Node 26, PostgreSQL and Keycloak, then:

```sh
install -d -m 0750 /etc/coforms
coforms init --config /etc/coforms/coforms.toml \
  --database-url postgres://coforms:…@db.example.com:5432/coforms \
  --public-url https://forms.example.com \
  --keycloak-url https://sso.example.com --keycloak-realm coforms \
  --keycloak-client-secret '…' \
  --smtp-url smtp://mail.example.com:587 --mail-from coforms@example.com \
  --admin-email admin@example.com --admin-password 'a long password' \
  --no-serve
systemctl enable --now coforms.service coforms-worker.service
```

`coforms init` writes the configuration file with mode `0600`. The units in `deploy/systemd/` run the same binary as the `coforms` user and read secrets from `/etc/coforms/coforms.env` as `COFORMS_*` variables.

## Configuration precedence

A command-line flag wins over the environment, which wins over the configuration file, which wins over the default. Secrets are never in the repository: `coforms init` writes them to the file or you pass them through the environment.

## Behind a reverse proxy

Terminate TLS at the proxy and set `COFORMS_PUBLIC_URL` to the public HTTPS URL; sign-in redirects use it. Forward WebSocket upgrades to `/api/v1/realtime` and do not buffer `/api/v1/realtime/events`, or the interface falls back to polling.

## Identity

Sign-in is OIDC through Keycloak. The realm files in `deploy/keycloak/realms/` set up the `coforms` confidential client for the server and the `coforms-cli` public client with the device grant for the CLI. To federate with Active Directory or Entra ID, configure user federation or an identity provider in that realm; CoForms sees only immutable subject IDs and group names, and synchronizes group membership at sign-in and on the worker's schedule.

## Health and readiness

`GET /healthz` answers as soon as the process serves. `GET /readyz` answers once the database is reachable and migrated, and is the probe Compose and the units use. `coforms doctor` is the deeper check for an operator; see [Operations](operations.md).
