# CLI reference

<!-- description: The CoForms command line: service commands (init, serve, migrate, worker, admin, seed, doctor, version), flow commands (init, validate, pull, push, publish, diff, dry-run) and the story commands (login, grant, instance, task, undo, log) with --json output. -->

One executable, `coforms`, runs the service and drives the engine. Every command accepts `--json` for one JSON object on standard output, so scripts never parse prose. Exit code 0 means success; a refusal or an error exits non-zero and names the reason.

In a source checkout, `coforms` is `pnpm exec node --experimental-strip-types cli/main.ts`. In the container image and the bare-metal install it is `coforms`.

## Service commands

These read the configuration file, the `COFORMS_*` environment and the flags; a flag wins over the environment, which wins over the file, which wins over the default.

| Command | Does |
|---|---|
| `coforms init --admin-email <email> --admin-password <password> [--config <path>] [--smtp-url <url>] [--mail-from <address>] [--no-serve] [--no-open]` | Writes the configuration, creates the database, migrates, creates the first administrator and serves. |
| `coforms serve [--auto-migrate]` | Serves the public URL: the interface at the root and the API under `/api/v1`. |
| `coforms migrate [--status]` | Applies the pending schema migrations and reports the ones it applied; `--status` lists applied and pending. |
| `coforms worker` | Delivers the outbox through SMTP with retries and backoff, fires due timers, and runs the scheduled directory sync. |
| `coforms admin create --admin-email <email> --admin-password <password>` | Creates the first administrator. |
| `coforms admin rebuild` | Folds every projection out of the log again. |
| `coforms admin sync` | Synchronizes every known account with the directory once (ID-5). |
| `coforms admin deprovision <user-id>` | Deprovisions a directory user through the server: the account is disabled and the tasks the person holds return to the pool. Sign in first. |
| `coforms admin backup --out <file>` | Writes the log and the operational state beside it to one file. |
| `coforms admin restore <file> [--database-url <url>]` | Loads a backup into an empty store and rebuilds the projections. |
| `coforms seed demo [--profile story\|organization]` | Loads a demo and prints its credentials once. `story` (the default) has the six people and the one flow of the golden paths, for scripts and tests. `organization` is a made-up museum with 13 people, seven flows and six weeks of submissions. A second run changes nothing. |
| `coforms seed clear --yes` | Removes only the records the seed created. |
| `coforms doctor` | Reports the version and checks the configuration, the session key, the database, the identity provider and email. |
| `coforms version` | Prints `coforms <version>`. |

Backup, restore and upgrade are described step by step in [Operations](operations.md).

## Flow commands

Flow commands work on a definition file and on the draft of a flow on the server. Sign in first with `coforms login`.

| Command | Does |
|---|---|
| `coforms flow init <slug>` | Writes `<slug>.flow.json`, a canonical definition with one request step. |
| `coforms flow validate <file>` | Validates the file against the schema, compiles its rules and resolves its targets. Exits non-zero and names each error by path. Warns about a `reject` that goes on to the next step. Changes nothing on the server. |
| `coforms flow pull <slug>` | Writes the draft to `<slug>.flow.json` in canonical form. A pull after a push gives the same bytes. |
| `coforms flow push <file>` | Turns the differences between the file and the draft into operations on the draft. A structural change needs `flow.build`; a label change needs `flow.edit`. |
| `coforms flow publish <slug>` | Publishes the draft as the next version with its content hash. |
| `coforms flow diff <slug> --from <v\|draft> --to <v\|draft>` | The field-level difference between two versions, or a version and the draft. |
| `coforms flow dry-run <slug> --data <file> [--version <v\|draft>] [--as <principal>] [--advance <P1D\|PT4H>]` | Runs a version or the draft against the data file: the route with the skipped steps and their conditions, the assignees of each step and the target they resolve through, the preview inbox, and the timers a moved clock fires. `--as` needs `org.impersonate` and is logged. |
| `coforms flow performance <slug> [--from <day>] [--to <day>] [--version <v>]` | How the form performs over a period (the last twelve weeks): how many were sent and finished, and for each step the typical time and the slowest tenth, sent back, taken over, late, and the outcomes. A day is `YYYY-MM-DD` in UTC. With fewer than five passes it prints their times. |
| `coforms flow export <slug> --out <file.csv> [--from <day>] [--to <day>] [--version <v>] [--state <state>]` | Writes the submissions you may read to a CSV file, a row each. |

```sh
coforms flow init course-overload
# edit course-overload.flow.json
coforms flow validate course-overload.flow.json
coforms flow push course-overload.flow.json
coforms flow dry-run course-overload --data fixtures/sam.json
coforms flow publish course-overload
```

## Sign in

| Command | Does |
|---|---|
| `coforms login [--server <url>]` | Signs in through the identity provider's device flow: the command shows a URL and a code, you approve in a browser, and the credential is stored per server and refreshed before each command. |
| `coforms login --server <url> --as <demo person> [--demo-key <key>]` | Signs in to a demo server as one of its people, by full name, address or id. `COFORMS_DEMO_KEY` also gives the key. |
| `coforms login --server <url> --username <name> --password <secret>` | A scripted sign-in against the local directory, for automation. |
| `coforms logout` | Forgets the credential of the server. |

The server is `--server`, else `COFORMS_SERVER`, else the last sign-in. The credential file is `$COFORMS_CREDENTIALS` or `~/.config/coforms/credentials.json`.

## Grants

| Command | Does |
|---|---|
| `coforms grant add <principal> <scope[,scope]> <resource>` | Grants the scopes. `user:lee`, `group:CS-Chairs` or `team:registrar-office` on `org`, `flow:<slug>` or `flow:<slug>/step:<key>`. |
| `coforms grant list <resource>` | Lists the grants on the resource as scopes. |
| `coforms grant revoke <principal> <scope[,scope]> <resource>` | Revokes the scopes. |

```sh
coforms grant add group:All-Students instance.start flow:course-overload
coforms grant add user:jordan step.outcome:send_back flow:course-overload/step:registrar
coforms grant list flow:course-overload
```

## Instances

| Command | Does |
|---|---|
| `coforms instance start <slug> --data <file>` | Starts a submission with the values in the file. Prints the instance ID. |
| `coforms instance edit <id> --data <file>` | Edits the draft values. |
| `coforms instance submit <id> [--data <file>]` | Submits the draft. |
| `coforms instance list [--flow <slug>] [--state <state>] [--step <key>] [--overdue]` | The submissions you may read, the longest waiting first: the ID, the flow, the starter, the step, who it waits on and for how long. The states are `waiting`, `unclaimed`, `overdue`, `unroutable`, `done`, `withdrawn`, `cancelled` and `draft` (your own). |
| `coforms instance show <id>` | The instance as the current step sees it: values, status line, tracker. |
| `coforms instance timeline <id> [--with-changes]` | The timeline; `--with-changes` adds the configuration changes in order. |
| `coforms instance comments <id>` | The conversation on the submission, as you may read it. |
| `coforms instance comment <id> "<text>" [--about field:<key>\|step:<key>] [--reply-to <comment>] [--private]` | Comments on it. `@Priya Raman` in the text names a person who may read the submission and sends them an email. `--private` keeps the comment to the people who decide: the starter does not see it. |
| `coforms instance withdraw <id> --reason <text>` | Withdraws your own submission. |
| `coforms instance cancel <id> --reason <text>` | Cancels a submission; it needs `instance.cancel`. |
| `coforms instance undo <id>` | Undoes the withdrawal or the cancellation of the instance, so it reopens at the step it was closed at. |

## Tasks

| Command | Does |
|---|---|
| `coforms task list [--available \| --mine \| --started]` | The inbox tabs. |
| `coforms task show <id>` | One task. |
| `coforms task claim <id>` | Claims it. |
| `coforms task complete <id> --outcome <outcome> [--data <file>] [--set <field>=<value>]... [--comment <text>] [--to <step>]` | Completes it with an outcome, which may end the submission or lead to another step; `--comment` says why. `--set` fills in one field of the form and wins over `--data`; `--set approval="signed:Ingrid Soto"` signs a signature field as you. `--to` names the step a send back returns to. |
| `coforms task decide <id> --outcome <outcome> [--comment <text>]` | Records your decision on a step that needs several people. Nobody claims it first. |
| `coforms task takeover <id> --reason <text>` | Takes over a claimed task when the step allows it. |
| `coforms task release <id> [--reason <text>]` | Releases it to the pool. |
| `coforms task reassign <id> --to <principal> --reason <text> [--from <principal>]` | Reassigns it as a flow owner. On a step that needs several people, the person joins them, or replaces `--from`. |

## Undo and the log

| Command | Does |
|---|---|
| `coforms undo <event-seq> --instance <id> --reason <text>` | Undoes the latest action of an instance, named by its sequence number. |
| `coforms log [--instance <id>] [--limit <n>]` | The events you may read, in log order; filtered by instance, the newest `n`. |

## Exit codes and errors

| Code | Meaning |
|---|---|
| 0 | Done. |
| 1 | Refused or failed. The message names the reason: a missing scope and the scope that would allow it, a stale version, an invalid definition with its path, a server that is not reachable. |

With `--json` the error is `{"ok": false, "error": "<reason>"}` on standard output.
