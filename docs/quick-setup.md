# Set it up locally

<!-- description: Install CoForms from a copy of the repository with one command, load the demo organization and open your first flow in under ten minutes. Docker, Node 26 and pnpm 10 are all you need. -->

This page takes a fresh machine to a running CoForms with a demo organization. It needs Docker with Compose, Node 26 and pnpm 10, and a copy of the repository.

To look around first, [try the demo](try.md) in your browser. These steps give you `main`, which this guide describes. The last release, [0.1.0](https://github.com/4esv/coforms/releases/tag/v0.1.0), is older and has another interface.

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

This is the one documented bootstrap command. It builds the interface, starts PostgreSQL, Keycloak and Mailpit from `deploy/compose.yaml` when they are not reachable, then runs `coforms init`, which writes the configuration file, creates the database, applies the schema migrations, creates the first administrator and serves `http://localhost:8080` until you stop it.

The defaults are development values. Each one is a `COFORMS_*` variable you can set before the command; the table is in [Deployment](deployment.md).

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

This runs `coforms seed demo --profile organization`. It loads Harrowfield State University, which is made up: 48 people with managers, ten teams, four directory groups, ten published flows and about 380 requests from the last six months. It prints each address with its generated password, and the URL of each flow, once. CoForms stores no password; if you lose them, run `make seed-clear` and `make seed` again.

Sign in as one of these people, each in a private window, to see the same work from different sides:

| Person | What waits for them |
|---|---|
| Monica Alvarez, department administrator | Requests of every kind, some of them returned for changes, and a draft |
| Diane Kaplan, department chair | Purchases, trips and access requests that wait for her approval |
| James Caldwell, procurement officer | The procurement queue, with requests that he has taken |
| Robert Lindqvist, director of finance | Purchases and contracts to sign, and two committees |
| Priya Natarajan, security analyst | Reviews of access requests, vendors, contracts and large purchases |
| Eric Halvorsen, platform administrator | Every form and its builder, the teams and the grants |

The history went through the same engine as your own work, so the timelines, the returns, the takeovers and the late tasks are real records. Its emails are marked `suppressed` and are never sent. Times fall in working hours of the time zone of the command; set `TZ`, for example `TZ=Europe/Oslo make seed`, for another one.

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

- Follow [what to do first](try.md#what-to-do-first) as these people.
- Build your own form in the browser: [Build a form](builder.md).
- Or write it as a file: [A form as a file](flow-files.md).
- Put it on a server: [Deployment](deployment.md).
