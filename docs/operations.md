# Operations

<!-- description: Keep a CoForms installation: the doctor check, backup with coforms admin backup or pg_dump, restore into an empty store, schema migration, the upgrade procedure, rebuilding the projections, and what the worker does. Each procedure is tested in CI. -->

The log is canonical. Every projection folds out of it, and `coforms admin rebuild` folds it again. That makes operations simple: back up the log, restore it into an empty store, rebuild, and the store answers exactly like before. The integration suite runs each procedure on this page against the real stack on every change.

## Check

```sh
coforms doctor --config /etc/coforms/coforms.toml
```

```text
ok version: coforms 0.1.0
ok config: /etc/coforms/coforms.toml -> https://forms.example.com
ok session encryption key: 32-byte key in base64
ok database: 22 migration(s) applied
ok identity provider: https://sso.example.com/realms/coforms
ok email: smtp://mail.example.com:587
```

Every line says `ok` or `fail` with the reason, and `--json` gives the same as one object with `ok`, `version` and `checks`. Run it after an install, after an upgrade and when something looks wrong.

## Backup

Two procedures. Use the first for a portable archive of what CoForms owns, the second for a full copy of the database.

**CoForms backup.** Writes the log, the seed records, the attached files and the delivery state of the outbox to one JSON file with mode `0600`:

```sh
coforms admin backup --out /var/backups/coforms/$(date +%F).json --config /etc/coforms/coforms.toml
```

The file names the CoForms version that wrote it. It holds at most 256 MB of attached files; with more, the command says so and you use `pg_dump`. Sessions and sign-in attempts expire and are not included; a restored installation asks people to sign in again. The keys of [agents](agents.md) are not included either: the agents come back, and each needs a new key.

**pg_dump.** A full copy of the database, including sessions and the hashes of the keys of agents:

```sh
pg_dump --format=custom --file=/var/backups/coforms/$(date +%F).dump "$COFORMS_DATABASE_URL"
```

Use a `pg_dump` of the same major version as the server. Keycloak keeps the users and their passwords; back it up with its own database or `kc.sh export`.

## Restore

**From a CoForms backup**, into an empty store. The command creates the database when it is missing, migrates it, loads the log, and rebuilds the projections. A store that already holds events is refused, because the log is append-only and two logs do not merge:

```sh
coforms admin restore /var/backups/coforms/2026-11-05.json \
  --config /etc/coforms/coforms.toml \
  --database-url postgres://coforms:…@db.example.com:5432/coforms_restored
```

Point the configuration at the restored database, run `coforms doctor`, and start the services.

**From a pg_dump**:

```sh
createdb coforms_restored
pg_restore --dbname=postgres://coforms:…@db.example.com:5432/coforms_restored /var/backups/coforms/2026-11-05.dump
coforms migrate --database-url postgres://coforms:…@db.example.com:5432/coforms_restored
```

## Schema migration

Migrations are versioned SQL files that `coforms migrate` applies in one transaction each. `coforms migrate --status` lists the applied and the pending versions, and `coforms migrate` on a migrated store applies nothing and says so. The server refuses to serve a store with pending migrations unless it runs with `--auto-migrate`, which the Compose service does.

## Upgrade

1. Read the changelog of the new version. A breaking change lists its migration steps under Breaking.
2. Stop the worker, then the server: `systemctl stop coforms-worker coforms`, or scale the Compose services to zero.
3. Back up: `coforms admin backup --out …` or `pg_dump`.
4. Install the new version: check out the tag, then build the image, or run `pnpm install --frozen-lockfile` and `pnpm build`. No image is published.
5. Migrate: `coforms migrate --config /etc/coforms/coforms.toml`.
6. Check: `coforms doctor`. The version line names the new version.
7. Start the server, then the worker. Open the public URL and sign in.

To roll back, stop the services, restore the backup into an empty store with the old version, and start the old version against it.

## Rebuild

```sh
coforms admin rebuild --config /etc/coforms/coforms.toml
```

Truncates every projection and folds the log again, in one transaction. It keeps the delivery state of the outbox, so a sent email is never sent twice, it keeps the keys of agents, and it re-applies every clear of a demo seed, so a cleared demo never comes back. Run it after a restore (the restore command does), or when a projection is suspected to be wrong.

## The worker

`coforms worker` runs beside the server and does four things on a schedule: makes the [connector calls](connectors.md) of completed steps; delivers the outbox through SMTP with retries and exponential backoff, recording `queued`, `sent` or `failed` with the attempt count and the last error on each message; fires the timers that are due, exactly once each, and with them the start and the end of an [absence](away.md); and synchronizes group membership from the identity provider. A flow owner sends a message again from the request ("Send again"), or through `POST /api/v1/instances/{id}/mail/{mailId}/resend`: the row is queued again and the log records the resend. More than one worker may run; the store is the only queue, and a row is claimed in a transaction.

## Directory sync and deprovisioning

The worker synchronizes every known account with the identity provider every `COFORMS_DIRECTORY_SYNC_SECONDS` (300 by default; `0` disables the schedule). A sign-in synchronizes the person who signs in, and `coforms admin sync` runs one pass by hand. A user disabled or deleted in the directory is deprovisioned: every task they hold returns to the pool with the reason on the timeline, their [agents](agents.md) end, and the log records `user.deprovisioned@1`. An administrator deprovisions a user directly with `coforms admin deprovision <user-id>` (after `coforms login`) or `POST /api/v1/admin/users/{id}/deprovision`, and a re-enabled user is provisioned again on the next sync.

## Demo seed

`coforms seed demo --profile organization` loads an idempotent demo organization with a history, and `coforms seed clear --yes` removes only its records. The messages of the history have the delivery status `suppressed`: the worker never sends them, and a rebuild and a backup keep the status. See [Set it up locally](quick-setup.md).

## Logs

The server and the worker log to stderr, one line per event. Under systemd the journal keeps them; under Compose the container runtime does.
