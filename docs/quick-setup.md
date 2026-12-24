# Quick setup

<!-- description: Install CoForms from a copy of the repository with one command, load the demo organization and open your first flow in under ten minutes. Docker, Node 26 and pnpm 10 are all you need. -->

This page takes a fresh machine to a running CoForms with a demo organization. It needs Docker with Compose, Node 26 and pnpm 10, and a copy of the repository.

## Only want to look?

The demo needs Docker and nothing else. It has no Keycloak and no passwords: you choose a person and act as them, and you switch whenever you want to see the other side of a form.

```sh
git clone https://github.com/4esv/coforms.git
cd coforms
docker build -f deploy/Dockerfile -t coforms:local .
docker compose -f deploy/compose.demo.yaml up -d --wait
```

Open `http://localhost:8080`. [Deployment](deployment.md#the-demo) says how to reset it and how to show it to other people. The rest of this page sets up an installation with real sign-in.

## 1. Get the code

```sh
git clone https://github.com/4esv/coforms.git
cd coforms
make setup
```

`make setup` installs the pinned dependencies. It also installs the Chromium build that the browser test suite uses; that download is the slow part.

## 2. Start it

```sh
make init
```

This is the one documented bootstrap command. It starts PostgreSQL, Keycloak and Mailpit from `deploy/compose.yaml` when they are not reachable, then runs `coforms init`, which writes the configuration file, creates the database, applies the schema migrations, creates the first administrator and serves `http://localhost:8080` until you stop it.

The defaults are development values. Each one is an `COFORMS_*` variable you can set before the command; the table is in [Deployment](deployment.md).

| What | Default |
|---|---|
| Public URL | `http://localhost:8080` |
| Administrator | `admin@example.com` / `admin-dev-password` |
| Keycloak | `http://localhost:8081`, realm `coforms-local`, admin `admin` / `admin` |
| Email | `smtp://127.0.0.1:1025`, the Mailpit of the stack, read at `http://localhost:8025` |
| Configuration file | `~/.config/coforms/coforms.toml` |

## 3. Load the demo organization

From a second terminal:

```sh
make seed
```

This runs `coforms seed demo --profile organization`. It loads the Merrowbank Science Museum, which is made up: 13 people with managers, four teams, two directory groups, seven published flows and about fifty submissions from the last six weeks. It prints each address with its generated password, and the URL of each flow, once. CoForms stores no password; if you lose them, run `make seed-clear` and `make seed` again.

Sign in as one of these people, each in a private window, to see the same work from different sides:

| Person | What waits for them |
|---|---|
| Kofi Mensah, technician | Equipment to hand out and take back, and a report that is late |
| Beatriz Navarro, finance | A trip over the limit and a purchase that a colleague gave her |
| Hana Watabe, curator | The exhibit committee, and a proposal of her own that is still a draft |
| Dilys Morgan, office manager | A travel request that found no approver, because the director has no manager |
| Ingrid Solheim, director | A purchase that passed its deadline and an accident to sign off |

The history went through the same engine as your own work, so the timelines, the send backs, the takeovers and the late tasks are real records. Its emails are marked `suppressed` and are never sent. Times fall in working hours of the time zone of the command; set `TZ`, for example `TZ=Europe/Oslo make seed`, for another one.

Some tasks still have a reminder or a deadline ahead of them. Those are live: a running worker sends them when they are due, to addresses at `example.org`.

## 4. Send email (optional)

The Compose stack runs Mailpit as a real SMTP sink, and `make init` configured its SMTP URL. To see the assignment, reminder and escalation emails, run the worker from a third terminal and open `http://localhost:8025`:

```sh
make worker
```

Without an SMTP URL the worker logs each queued side effect once and sends nothing, so an installation without a mail server still runs.

## 5. Check the installation

```sh
make doctor
```

`coforms doctor` reports the version and checks the configuration, the session key, the database and its migrations, the identity provider and the mail transport. Every line says `ok` or `fail` with the reason.

## 6. Remove the demo

```sh
make seed-clear
```

Only the seeded records go. The append-only log keeps their events as the audit record, and a rebuild of the projections never brings the demo back.

## Next

- Build your own flow in the browser: [The builder](builder.md).
- Or write it as a file and push it from the terminal: [CLI reference](cli.md), starting with `coforms flow init`.
- Put it on a server: [Deployment](deployment.md).
