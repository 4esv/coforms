# Deployment

<!-- description: Deploy CoForms with Docker Compose or on bare metal with systemd: the one container image, the configuration file with environment overrides, the COFORMS_* variables, PostgreSQL, Keycloak and SMTP, health endpoints and the first administrator. -->

CoForms is one executable in one container image, with a Compose file and two systemd units. It needs PostgreSQL for the store and the job queue, Keycloak for sign-in and an SMTP server for email.

This page describes `main`. The last release, [0.1.0](https://github.com/4esv/coforms/releases/tag/v0.1.0), is older: read [its own copy of this page](https://github.com/4esv/coforms/blob/v0.1.0/docs/deployment.md) if you deploy it.

## The pieces

| Service | Role |
|---|---|
| `coforms serve` | The engine and the interface on one port. The interface at the root, the API under `/api/v1`, `/healthz` for liveness and `/readyz` for readiness. |
| `coforms worker` | Delivers the outbox through SMTP with retries and backoff, makes the connector calls of completed steps, fires the due timers, and runs the scheduled directory sync. Reads the same store as the server and decides nothing on its own. |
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

Open `http://localhost:8080` and sign in with that account. The browser reaches Keycloak at `http://localhost:8081` and the containers reach it at `http://keycloak:8080`, so the stack names both: `COFORMS_KEYCLOAK_PUBLIC_URL` is the issuer and the sign-in page, and `COFORMS_OIDC_ISSUER_URL` is the address the server and the worker call. For a deployment, set `COFORMS_PUBLIC_URL` and `COFORMS_KEYCLOAK_PUBLIC_URL` to the HTTPS addresses people open, add the return address to the client ([Identity](#identity)), and change the passwords, the client secret and the session key. The stack starts Keycloak in its development mode and publishes the ports of PostgreSQL, Keycloak and Mailpit on every address of the machine, so for real work use a Keycloak and a PostgreSQL of your own, or change that in a copy of the file.

| Variable | Default | Purpose |
|---|---|---|
| `COFORMS_ORGANIZATION` | empty | The name of your organization, as the interface, emails and printed requests show it. |
| `COFORMS_TIME_ZONE` | `UTC` | The time zone of your organization, by its IANA name, such as `America/New_York`. Emails and printed requests show their times in it. |
| `COFORMS_PUBLIC_URL` | `http://localhost:8080` | The URL people open. Sign-in returns to it. |
| `COFORMS_HTTP_PORT` | `8080` | The published port of the server. |
| `COFORMS_DATABASE_URL` | `postgres://coforms:coforms@postgres:5432/coforms` | The store. |
| `COFORMS_OIDC_ISSUER_URL` | `http://keycloak:8080/realms/coforms-local` | The Keycloak realm, at the address that the containers call. |
| `COFORMS_KEYCLOAK_PUBLIC_URL` | `http://localhost:8081` | The Keycloak address that a browser opens. |
| `COFORMS_OIDC_CLIENT_ID`, `COFORMS_OIDC_CLIENT_SECRET` | `coforms`, `coforms-dev-secret` | The confidential client of the server. |
| `COFORMS_SMTP_URL`, `COFORMS_MAIL_FROM` | `smtp://mailpit:1025`, `coforms@localhost` | The mail transport and sender. |
| `COFORMS_SESSION_IDLE_MINUTES`, `COFORMS_SESSION_ABSOLUTE_HOURS` | `30`, `12` | The browser session limits. |
| `COFORMS_SESSION_ENCRYPTION_KEY` | written by `coforms init`; a local test key in Compose | A 32-byte key in base64 that seals stored refresh tokens. |
| `COFORMS_FILES_MAX_MEGABYTES` | `20` | The largest file that a person may attach. A reverse proxy needs the same limit. |
| `COFORMS_FILES_DAILY_MEGABYTES` | `1000` | The most that one person may upload in 24 hours. |
| `COFORMS_AGENTS` | `true` | Whether people can have [agents](agents.md). `false` stops every key at once. |
| `COFORMS_AGENTS_MAX_DAYS` | `365` | The longest that the key of an agent can last, in days. |
| `COFORMS_AGENTS_WRITES` | `60` | The changes that one agent may make in a minute; `0` sets no limit. |
| `COFORMS_ABSENCE_LONGEST_DAYS` | `90` | The longest period, in days, for which a person who is away can name a stand-in. |
| `COFORMS_DIRECTORY_SYNC_SECONDS` | `300` | How often the worker synchronizes the accounts with the directory; `0` disables the schedule. |
| `COFORMS_CONNECTOR_SECRETS` | empty | The connector secrets as JSON. See [Connectors](connectors.md). |
| `COFORMS_CONNECTOR_PRIVATE_HOSTS` | empty | The private hosts, addresses and ranges that a connector may call, with commas. |
| `COFORMS_LOG_LEVEL` | `info` | The log level. |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | `coforms`, `coforms`, `coforms`, `5432` | The PostgreSQL service. |
| `KEYCLOAK_ADMIN`, `KEYCLOAK_ADMIN_PASSWORD`, `KEYCLOAK_DB` | `admin`, `admin`, `keycloak` | The Keycloak service. The pages for people and groups use this administrator. |

Without Compose, the server and the worker take the identity provider from `COFORMS_KEYCLOAK_URL`, `COFORMS_KEYCLOAK_REALM`, `COFORMS_KEYCLOAK_CLIENT_ID`, `COFORMS_KEYCLOAK_CLIENT_SECRET`, `COFORMS_KEYCLOAK_ADMIN_USER` and `COFORMS_KEYCLOAK_ADMIN_PASSWORD`. The Compose file does not read these six.

Change every default password before the stack faces a network. [`deploy/README.md`](../deploy/README.md) lists the realm files Keycloak imports and the full variable table.

## The demo

A demo without Keycloak and without passwords has its own Compose file. See [The demo server](demo.md).

## Bare metal

You need Node 26, pnpm 10, PostgreSQL, and a Keycloak with a realm for CoForms ([Identity](#identity)). No package is published, so build a checkout. As root:

```sh
git clone https://github.com/4esv/coforms.git /opt/coforms
cd /opt/coforms
pnpm install --frozen-lockfile
pnpm build
printf '#!/bin/sh\nexec node /opt/coforms/dist/cli/main.js "$@"\n' > /usr/local/bin/coforms
chmod 0755 /usr/local/bin/coforms
useradd --system --user-group coforms
install -d -o coforms -g coforms -m 0750 /etc/coforms
install -m 0644 deploy/systemd/*.service /etc/systemd/system/
systemctl daemon-reload
```

Then write the configuration as the user that the service runs as, and start it:

```sh
runuser -u coforms -- coforms init --config /etc/coforms/coforms.toml \
  --database-url postgres://coforms:…@db.example.com:5432/coforms \
  --public-url https://forms.example.com \
  --keycloak-url https://sso.example.com --keycloak-realm coforms \
  --keycloak-client-secret '…' \
  --keycloak-admin-user admin --keycloak-admin-password '…' \
  --smtp-url smtp://mail.example.com:587 --mail-from coforms@example.com \
  --admin-email admin@example.com --admin-password 'a long password' \
  --no-serve
systemctl enable --now coforms.service coforms-worker.service
```

`coforms init` writes the configuration file with mode `0600`, so only that user reads it. The administrator of Keycloak is one of its `master` realm: CoForms reads and makes people and groups with it. The units in `deploy/systemd/` run the same binary as the `coforms` user and read secrets from `/etc/coforms/coforms.env` as `COFORMS_*` variables.

## Configuration precedence

A command-line flag wins over the environment, which wins over the configuration file, which wins over the default. Secrets are never in the repository: `coforms init` writes them to the file or you pass them through the environment.

## Behind a reverse proxy

Terminate TLS at the proxy and set `COFORMS_PUBLIC_URL` to the public HTTPS URL; sign-in redirects use it. Forward WebSocket upgrades to `/api/v1/realtime` and do not buffer `/api/v1/realtime/events`, or the interface falls back to polling. Allow bodies as large as `COFORMS_FILES_MAX_MEGABYTES` (nginx: `client_max_body_size 20m`), or people cannot attach files.

## Identity

Sign-in is OIDC through Keycloak. The realm files in `deploy/keycloak/realms/` set up the `coforms` confidential client for the server and the `coforms-cli` public client with the device grant for the CLI. They hold test values: change the client secret, and add `<public URL>/api/v1/auth/callback` to the valid redirect addresses of the client `coforms`, because the files allow `localhost` only. To federate with Active Directory or Entra ID, configure user federation or an identity provider in that realm; CoForms sees only immutable subject IDs and group names, and synchronizes group membership at sign-in and on the worker's schedule.

## Health and readiness

`GET /healthz` answers as soon as the process serves. `GET /readyz` answers once the database is reachable and migrated, and is the probe Compose and the units use. `coforms doctor` is the deeper check for an operator; see [Operations](operations.md).
