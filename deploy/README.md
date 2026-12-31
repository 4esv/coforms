# Deployment configuration

`compose.yaml`, its environment variables and its service names are a public
surface (MVP.md 9.1). `make stack` runs
`docker compose -f deploy/compose.yaml up --wait`. Issue #97 adds the stack.

## Quick start

`make init` is the documented one-command bootstrap of DE-1. It builds the
interface, starts the Compose `postgres`, `keycloak` and `mailpit` services when they are not reachable, then
runs `coforms init`, which writes the configuration, creates the database, runs
the migrations, creates the first administrator and serves the configured
public URL. It reads the `COFORMS_*` variables of the environment, and no `.env` file.

| Variable | Default in `make init` |
|---|---|
| `COFORMS_CONFIG` | `$XDG_CONFIG_HOME/coforms/coforms.toml` (or `$HOME/.config/coforms/coforms.toml`) |
| `COFORMS_DATABASE_URL` | `postgres://coforms:coforms@127.0.0.1:5432/coforms` |
| `COFORMS_PUBLIC_URL` | `http://localhost:8080` |
| `COFORMS_KEYCLOAK_URL` | `http://localhost:8081` |
| `COFORMS_KEYCLOAK_REALM` | `coforms-local` |
| `COFORMS_KEYCLOAK_ADMIN_USER` | `admin` |
| `COFORMS_KEYCLOAK_ADMIN_PASSWORD` | `admin` |
| `COFORMS_ADMIN_EMAIL` | `admin@example.com` |
| `COFORMS_ADMIN_PASSWORD` | `admin-dev-password` |
| `COFORMS_SMTP_URL` | `smtp://127.0.0.1:1025`, the Mailpit of the stack |
| `COFORMS_MAIL_FROM` | `coforms@localhost` |
| `COFORMS_ORGANIZATION` | empty |
| `COFORMS_TIME_ZONE` | `UTC` |
| `COFORMS_DIRECTORY_SYNC_SECONDS` | `300` |
| `COFORMS_FILES_MAX_MEGABYTES` | `20` |
| `COFORMS_FILES_DAILY_MEGABYTES` | `1000` |
| `COFORMS_AGENTS` | `true` |
| `COFORMS_AGENTS_MAX_DAYS` | `365` |
| `COFORMS_AGENTS_WRITES` | `60` |
| `COFORMS_ABSENCE_LONGEST_DAYS` | `90` |

`make worker` runs the worker against the same configuration, and `make doctor`
runs the operator's check (DE-5). The procedures for backup, restore and
upgrade are in [`docs/operations.md`](../docs/operations.md).

`COFORMS_DIRECTORY_SYNC_SECONDS` (`directory.syncSeconds` in the file,
`--directory-sync-seconds` on the command line) is how often the worker
synchronizes every known account with the directory (ID-5): changed group
membership is recorded, a user disabled or deleted in the directory is
deprovisioned and the tasks they held return to the pool, and a re-enabled
user is provisioned again. `0` disables the schedule; a sign-in still
synchronizes the person who signs in, and `coforms admin sync` runs one pass.
A person's manager is the `manager` attribute of their Keycloak user
(`manager-of:starter` resolves to it); CoForms declares the attribute in the
realm's user profile the first time it sets one, because Keycloak keeps only
declared attributes.

## Demo without Keycloak

`compose.demo.yaml` runs PostgreSQL, the server and the worker on the demo
directory (ID-7, ADR 0016). [`docs/demo.md`](../docs/demo.md)
documents it, with the reset command and the demo key. `demo.sh` runs it on a
server behind a proxy, `caddy.example` is the site for Caddy, and
`compose.demo.proxy.yaml` joins the network of a proxy in a container.

## Demo seed

DE-4 gives a fresh installation a test organization that can be used end to
end and removed again:

```sh
make seed        # coforms seed demo --profile organization
make seed-clear  # coforms seed clear --yes
```

`make seed` loads the demo organization that `docs/quick-setup.md` describes:
48 people, ten teams, four groups, ten flows and about 380 requests with a
history. A first run uses plain names (`travel-authorization`); a run after a clear
adds `-2`, `-3` and so on, because the log keeps the cleared names.

`coforms seed demo` without a profile loads the small `story` demo that the
integration suite uses. It creates six demo users in the configured Keycloak realm, the
`registrar-office-<run>` and `chairs-<run>` teams, their grants, a published
`demo-course-overload-<run>` flow and four in-flight instances at the request,
advisor and registrar steps plus one done instance. It prints each demo email,
its generated password and its immutable id once, with the flow URL. CoForms
stores no password.

The records carry the profile `demo` in the operational `seed_records` table.
`coforms seed clear --config <path> --yes` deletes those Keycloak users and the
seeded projection rows, appends one `seed.cleared@1` event and marks the
records cleared. It touches no other record. The append-only log keeps the
events as the audit record, and `coforms admin rebuild` re-applies every cleared
record, so a rebuild never resurrects the demo. The flow list, the draft, the
instance read and the inbox exclude a cleared demo; `GET /api/v1/log` and
`/api/v1/state` still show the events.

`coforms seed demo --config <path> --json` prints the same credentials as one
JSON object. A second run reports the live profile and changes nothing; after a
clear it starts a new run with fresh ids, emails, team names and flow slug. One
demo is live at a time, whichever profile it has.

## Bare metal

The `coforms.service` and `coforms-worker.service` units in `systemd/` run the
same binary as the unprivileged `coforms` user. An installation writes the
configuration before it starts the units:

```sh
install -d -m 0750 /etc/coforms
coforms init --config /etc/coforms/coforms.toml \
  --admin-email admin@example.com --admin-password 'a long password' \
  --no-serve
systemctl enable --now coforms.service coforms-worker.service
```

`coforms init` writes the file with mode `0600`. Secrets may also come from
`/etc/coforms/coforms.env`, which the units read as `COFORMS_*` variables; a
command-line flag wins over the environment, which wins over the file, which
wins over the default (ADR 0011).

Add `--smtp-url smtp://mail.example.com:587 --mail-from coforms@example.com` to
`coforms init` to let the worker send email. Without an SMTP URL the worker
logs the queued side effects once and sends nothing, so an installation
without a mail server still runs; `coforms doctor` reports the check as
optional.

## Container

`deploy/Dockerfile` is a multi-stage Node 26 build. It runs `pnpm build`, copies
`dist/`, `schemas/`, `server/migrations/` and `interface/`, and runs as the
unprivileged `coforms` user. The server serves the interface at the site root and
the API under `/api/v1`, so one container answers both:

```sh
docker build -f deploy/Dockerfile -t coforms:local .
docker run --rm -p 8080:8080 coforms:local version
```

The image entry point is `node /app/dist/cli/main.js`, so the same image runs
`serve`, `worker`, `migrate` and `admin`.

## Email

The engine records each side effect in the outbox (SE-1, SE-2). The `worker`
claims the due rows, sends them through the SMTP URL and records `queued`,
`sent` or `failed` with the attempt count, the last error and an exponential
backoff. PostgreSQL is the only queue (ADR 0003), so a side effect and its
state change commit together.

Compose runs Mailpit as a real SMTP sink for development and CI. It is not a
fake in the product path: the worker opens an SMTP connection to it exactly as
it opens one to a production server. Open `http://localhost:8025` to read the
messages.

```sh
docker compose -f deploy/compose.yaml up -d --wait postgres keycloak mailpit
coforms init ... --smtp-url smtp://127.0.0.1:1025 --mail-from coforms@test.local
coforms worker --config /etc/coforms/coforms.toml
```

## Services

| Service | Image | Purpose |
|---|---|---|
| `postgres` | `postgres:17` | The store and job queue of ADR 0003. |
| `keycloak` | `quay.io/keycloak/keycloak:26.0` | The broker of ADR 0005. |
| `server` | `COFORMS_SERVER_IMAGE` | The engine. It answers under `/api/v1`. |
| `worker` | `COFORMS_WORKER_IMAGE` | Delivers the outbox through SMTP, with retries and backoff. |
| `mailpit` | `axllent/mailpit:v1.27.8` | A real SMTP sink for development and CI. SMTP on 1025, HTTP on 8025. |

No image is published. The server and the worker run `coforms:local`, the image
that the `docker build` command above makes. To run another image, set
`COFORMS_SERVER_IMAGE` and `COFORMS_WORKER_IMAGE`.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `POSTGRES_USER` | `coforms` | The PostgreSQL role. |
| `POSTGRES_PASSWORD` | `coforms` | The PostgreSQL password. |
| `POSTGRES_DB` | `coforms` | The CoForms database. |
| `POSTGRES_PORT` | `5432` | The published PostgreSQL port. |
| `KEYCLOAK_DB` | `keycloak` | The Keycloak database. |
| `KEYCLOAK_ADMIN` | `admin` | The Keycloak bootstrap admin. |
| `KEYCLOAK_ADMIN_PASSWORD` | `admin` | The admin password. |
| `KEYCLOAK_PORT` | `8081` | The published Keycloak port. |
| `COFORMS_SERVER_IMAGE` | `coforms:local` | The engine image. |
| `COFORMS_WORKER_IMAGE` | `coforms:local` | The worker image. |
| `COFORMS_HTTP_ADDR` | `0.0.0.0:8080` | The server listen address. |
| `COFORMS_HTTP_PORT` | `8080` | The published server port. |
| `COFORMS_PUBLIC_URL` | `http://localhost:8080` | The public server URL, and the base of the flow/instance link in every email. |
| `COFORMS_DATABASE_URL` | `postgres://coforms:coforms@postgres:5432/coforms` | The store URL. |
| `COFORMS_OIDC_ISSUER_URL` | `http://keycloak:8080/realms/coforms-local` | The realm issuer (legacy name for `COFORMS_KEYCLOAK_URL` and `COFORMS_KEYCLOAK_REALM`). |
| `COFORMS_IDENTITY_PROVIDER` | `keycloak` | `keycloak`, or `demo` for the demo directory (ID-7). |
| `COFORMS_DEMO_KEY` | none | The key that a first visit to a demo server needs. |
| `COFORMS_OIDC_CLIENT_ID` | `coforms` | The OIDC client id (legacy name). |
| `COFORMS_OIDC_CLIENT_SECRET` | `coforms-dev-secret` | The OIDC client secret (legacy name). |
| `COFORMS_KEYCLOAK_URL` | `http://localhost:8081` | The Keycloak base URL. |
| `COFORMS_KEYCLOAK_PUBLIC_URL` | `COFORMS_KEYCLOAK_URL`; `http://localhost:8081` in Compose | The Keycloak address a browser opens. Tokens name it as their issuer. |
| `COFORMS_KEYCLOAK_REALM` | `coforms-local` | The realm that signs users in. |
| `COFORMS_KEYCLOAK_CLIENT_ID` | `coforms` | The OIDC client id. |
| `COFORMS_KEYCLOAK_CLIENT_SECRET` | `coforms-dev-secret` | The OIDC client secret. |
| `COFORMS_KEYCLOAK_ADMIN_USER` | `admin` | The Keycloak bootstrap admin. |
| `COFORMS_KEYCLOAK_ADMIN_PASSWORD` | `admin` | The Keycloak bootstrap admin password. |
| `COFORMS_SESSION_COOKIE_NAME` | `coforms_session` | The server-side session cookie. |
| `COFORMS_SESSION_IDLE_MINUTES` | `30` | The idle timeout of a session. |
| `COFORMS_SESSION_ABSOLUTE_HOURS` | `12` | The absolute lifetime of a session. |
| `COFORMS_SESSION_ENCRYPTION_KEY` | a local test key in Compose, none otherwise | The base64 32-byte key that encrypts the refresh token at rest. `coforms init` writes one when the configuration has none, and `coforms doctor` checks it. |
| `COFORMS_SMTP_URL` | `smtp://mailpit:1025` in Compose, none otherwise | The SMTP URL the worker sends through. An empty value disables email and leaves the outbox queued. `coforms init` writes it when given `--smtp-url`, and `coforms doctor` checks it when configured. |
| `COFORMS_MAIL_FROM` | `coforms@localhost` | The envelope sender of every CoForms email. `coforms init` writes it when given `--mail-from`. |
| `MAILPIT_SMTP_PORT` | `1025` | The published Mailpit SMTP port. |
| `MAILPIT_HTTP_PORT` | `8025` | The published Mailpit HTTP port. |
| `MAILPIT_MAX_MESSAGES` | `5000` | How many messages Mailpit keeps. |
| `COFORMS_SERVER_URL` | `http://server:8080` | The server URL the worker uses. |
| `COFORMS_LOG_LEVEL` | `info` | The log level. |

## Keycloak realms

`keycloak/realms/` holds three test realms. Keycloak imports them at start.
`coforms-local` is the built-in local directory and the default of ID-6; it
needs no federation.

- `local-realm.json` is the built-in directory. It defines the `coforms` OIDC
  client with the authorization-code flow and the direct grant.
- `ad-realm.json` federates an on-premises Active Directory over LDAP and
  uses `objectGUID` as the immutable identifier (ID-1, ID-4). It is an
  optional override.
- `entra-realm.json` brokers Microsoft Entra ID over OIDC and maps the `oid`
  claim to `entra_object_id` (ID-1, ID-4). It is an optional override.

All realms define the `coforms` OIDC client. The values in the realm files
are local test values. A real deployment replaces them.
