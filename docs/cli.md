# CLI

<!-- description: The coforms command line: service commands, flow commands such as test, types, push and dry-run, and commands for grants, submissions, tasks, undo and the log. -->

One executable, `coforms`, runs the service and drives the engine. Every command accepts `--json` for one JSON object on standard output, so scripts never parse prose. Exit code 0 means success; a refusal or an error exits non-zero and names the reason.

In a checkout with Node 26, `coforms` is `node cli/main.ts` after `pnpm install`. In the container image it is the entry point.

## Service commands

These read the configuration file, the `COFORMS_*` environment and the flags; a flag wins over the environment, which wins over the file, which wins over the default.

| Command | Does |
|---|---|
| `coforms init --admin-email <email> --admin-password <password> [--config <path>] [--smtp-url <url>] [--mail-from <address>] [--organization <name>] [--time-zone <zone>] [--no-serve] [--no-open]` | Writes the configuration, creates the database, migrates, creates the first administrator and serves. |
| `coforms serve [--auto-migrate]` | Serves the public URL: the interface at the root and the API under `/api/v1`. |
| `coforms migrate [--status]` | Applies the pending schema migrations and reports the ones it applied; `--status` lists applied and pending. |
| `coforms worker` | Delivers the outbox through SMTP with retries and backoff, makes the [connector calls](connectors.md), fires due timers, and runs the scheduled directory sync. |
| `coforms admin create --admin-email <email> --admin-password <password>` | Creates the first administrator. |
| `coforms admin rebuild` | Folds every projection out of the log again. |
| `coforms admin sync` | Synchronizes every known account with the directory once (ID-5). |
| `coforms admin deprovision <user-id>` | Deprovisions a directory user through the server: the account is disabled and the tasks the person holds return to the pool. Sign in first. |
| `coforms admin backup --out <file>` | Writes the log and the operational state beside it to one file. |
| `coforms admin restore <file> [--database-url <url>]` | Loads a backup into an empty store and rebuilds the projections. |
| `coforms demo prepare [--empty] [--admin-email <email>]` | Makes a demo server ready: migrates, creates the administrator and, the first time, loads the university. A second run changes nothing. |
| `coforms demo reset --yes` | Starts the demo again from nothing while it runs. |
| `coforms demo restore <file> --yes` | Puts the backup of a demo in the place of what it holds, while it runs. |
| `coforms seed demo [--profile story\|organization]` | Loads a demo and prints its credentials once. `story` (the default) has the six people and the one flow of the golden paths, for scripts and tests. `organization` is a made-up university with 48 people, ten flows and six months of requests. A second run changes nothing. |
| `coforms seed clear --yes` | Removes only the records the seed created. |
| `coforms doctor` | Reports the version and checks the configuration, the session key, the database, the identity provider and email. |
| `coforms mcp [--server <url>]` | Gives an AI assistant the tools of a server over standard input and output. `COFORMS_AGENT_KEY` holds the key of the agent. See [Use an AI assistant](mcp.md). |
| `coforms version` | Prints `coforms <version>`. |

Backup, restore and upgrade are described step by step in [Operations](operations.md).

## Flow commands

[A form as a file](flow-files.md) and [Test a form](test-a-flow.md) explain these with examples. A flow file is `<slug>.flow.json`, or `<slug>.flow.ts` where a command reads one.

These need no server:

| Command | Does |
|---|---|
| `coforms flow init <slug> [--ts]` | Writes `<slug>.flow.json` with one request step, or with `--ts` a `<slug>.flow.ts` with a request and an approval. |
| `coforms flow validate <file>` | Checks the file and compiles its rules. Names every error with its place. Warns about a `reject` that goes on to the next step and about a step whose parts can all be skipped, and notes what is valid and may not do what you meant, such as a key that nothing reads. |
| `coforms flow test [<file> \| <folder>] [<case file>]` | Runs the test cases of a flow, or of every flow in a folder. The default is this folder, and the cases beside each flow. Exits with 1 when a case does not hold. |
| `coforms flow json <file> [--out <file>]` | The canonical JSON of a flow file. |
| `coforms flow types <file> [--out <file>]` | TypeScript types for the values, the steps and the outcomes. |

These work on the server. Sign in first:

| Command | Does |
|---|---|
| `coforms flow pull <slug>` | Writes the draft to `<slug>.flow.json` in canonical form. A pull after a push gives the same bytes. |
| `coforms flow push <file>` | Makes the draft equal to the file, and creates the flow when there is none. A structural change needs `flow.build`; a label change needs `flow.edit`. |
| `coforms flow publish <slug>` | Publishes the draft as the next version with its content hash. |
| `coforms flow rename <slug> "<title>"` | Gives the form another title. The slug, the draft and the versions stay. Needs `flow.edit`. |
| `coforms flow diff <slug> --from <v\|draft> --to <v\|draft>` | The field-level difference between two versions, or a version and the draft. |
| `coforms flow dry-run <slug> --data <file> [--version <v\|draft>] [--as <person>] [--advance <P1D\|PT4H>]` | Runs a version or the draft against the data: who each step goes to and through which target, the steps that are skipped and why, the emails, the timers that the moved clock fires, and each answer that a submit would refuse. `--as` takes an id, a full name or an address, needs `org.impersonate`, and is logged. The connector calls of the run stand in the `--json` output. |
| `coforms flow types <slug> [--version <v\|draft>] [--out <file>]` | The types of the newest published version, or of the one you name. |
| `coforms flow performance <slug> [--from <day>] [--to <day>] [--version <v>]` | How the form performs over a period (the last twelve weeks): how many were sent and finished, and for each step the typical time and the slowest tenth, returned, taken over, late, and the outcomes. A day is `YYYY-MM-DD` in UTC. With fewer than five passes it prints their times. |
| `coforms flow export <slug> --out <file.csv> [--from <day>] [--to <day>] [--version <v>] [--state <state>]` | Writes the requests you may read to a CSV file, a row each. |

Without a server, `push`, `pull`, `publish`, `diff` and `dry-run` work on a local store in `.coforms/`. Its dry run gives the route only, because it knows no people, and needs `--as` with any name.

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
| `coforms grant add <principal> <scope[,scope]> <resource>` | Grants the scopes on `org`, `flow:<slug>` or `flow:<slug>/step:<key>`. |
| `coforms grant list <resource>` | Lists the grants on `flow:<slug>` or `flow:<slug>/step:<key>` as scopes. |
| `coforms grant revoke <principal> <scope[,scope]> <resource>` | Revokes the scopes. |

The principal is an id for a person and `group:` with an id for a group. A team goes by its name. `coforms login` prints your own id, **Copy ID** on the page of a person gives theirs, and `GET /api/v1/admin/users` and `GET /api/v1/admin/groups` list them. A grant to a name that is no id is kept and gives nobody anything, so check it with `coforms grant list` or **Check access**.

```sh
coforms grant add group:4ee8dff3-64a7-4955-a7ea-04bd44116e88 instance.start flow:course-overload
coforms grant add 4b571b5b-dafe-46de-9141-8e9721d4dff0 step.outcome:send_back flow:course-overload/step:registrar
coforms grant add team:registrar-office step.outcome:approve flow:course-overload/step:registrar
coforms grant list flow:course-overload
```

## Instances

| Command | Does |
|---|---|
| `coforms instance start <slug> --data <file>` | Starts a request with the values in the file. Prints the instance ID. |
| `coforms instance edit <id> [--data <file>] [--set <field>=<value>]...` | Edits the draft values. A file field takes a path after `@`: `--set quotation=@quote.pdf` uploads the file. |
| `coforms instance submit <id> [--data <file>] [--set <field>=<value>]...` | Submits the draft. |
| `coforms instance files <id>` | The files in the fields that you see, with their size and digest. |
| `coforms instance file <id> <field> [--output <file>]` | Saves the file of one field. It never writes over a file. |
| `coforms instance redact-file <id> <field> --reason <text>` | Removes the content of a file for good; it needs `org.redact`. The name and the digest stay on the log. |
| `coforms instance list [--flow <slug>] [--state <state>] [--step <key>] [--overdue]` | The requests you may read, the longest waiting first: the ID, the flow, the requester, the step, who it waits on and for how long. The states are `waiting`, `unclaimed`, `overdue`, `unroutable`, `done`, `withdrawn`, `cancelled` and `draft` (your own). |
| `coforms instance show <id>` | The instance as the current step sees it: values, status line, tracker. |
| `coforms instance timeline <id> [--with-changes]` | The timeline; `--with-changes` adds the configuration changes in order. |
| `coforms instance comments <id>` | The conversation on the request, as you may read it. |
| `coforms instance comment <id> "<text>" [--about field:<key>\|step:<key>] [--reply-to <comment>] [--private]` | Comments on it. `@Priya Raman` in the text names a person who may read the request and sends them an email. `--private` keeps the comment to the people who decide: the requester does not see it. |
| `coforms instance withdraw <id> --reason <text>` | Withdraws your own request. |
| `coforms instance cancel <id> --reason <text>` | Cancels a request; it needs `instance.cancel`. |
| `coforms instance undo <id>` | Undoes the withdrawal or the cancellation of the instance, so it reopens at the step it was closed at. |

## Tasks

| Command | Does |
|---|---|
| `coforms task list [--available \| --mine \| --started]` | The inbox tabs. A task of somebody for whom you stand in says `for` and their name. |
| `coforms task show <id>` | One task. |
| `coforms task claim <id>` | Claims it. |
| `coforms task complete <id> --outcome <outcome> [--data <file>] [--set <field>=<value>]... [--comment <text>] [--to <step> [--part <key>]] [--use-prepared]` | Completes it with an outcome, which may end the request or lead to another step; `--comment` says why. `--set` fills in one field of the form and wins over `--data`; `--set approval="signed:Ingrid Soto"` signs a signature field as you, and `--set quotation=@quote.pdf` uploads a file. `--to` names the step a return returns to, and `--part` the part that you return it for. |
| `coforms task decide <id> --outcome <outcome> [--part <key>] [--comment <text>] [--use-prepared]` | Records your decision on a step that needs several people. Nobody claims it first. `--part` says for which part of the step; you can leave it out when you belong to one part. |
| `coforms task takeover <id> --reason <text>` | Takes over a claimed task when the step allows it. |
| `coforms task release <id> [--reason <text>]` | Releases it to the pool. |
| `coforms task reassign <id> --to <principal> --reason <text> [--from <principal>] [--part <key>]` | Reassigns it as a flow owner. On a step that needs several people, the person joins them, or replaces `--from`. `--part` names the part of the step that changes. |

## Agents

An agent acts for you with a key of its own. [Agents](agents.md) says what a key can do and what it never can.

| Command | Does |
|---|---|
| `coforms agent add "<name>" --may <permission[,permission]> --flow <slug> [--flow <slug>]... --days <n>` | Makes an agent and prints its key once. The permissions are `read`, `build`, `fill`, `submit` and `prepare`. `--flow '*'` is every form of yours. |
| `coforms agent list [--all]` | Your agents: what each may do, on which forms, when it was last used and when it ends. `--all` lists everybody's; it needs `org.grants`. |
| `coforms agent activity <name or id> [--limit <n>]` | What one of your agents did, the newest first. |
| `coforms agent end <name or id> [--all]` | Ends it. The key stops working at once. `--all` ends an agent of somebody else. |
| `coforms task prepare <id> --outcome <outcome> [--part <key>] --because <field or sentence>... [--comment <text>] [--set <field>=<value>]...` | With the key of an agent: prepares a decision for its person. `--because` names what it rests on: one word is the key of a field, more is a sentence. `--part` says for which part of the step, when the person decides for more than one. It changes nothing on the task. |
| `coforms task set-aside <id> [--agent <name>] [--part <key>]` | Drops what your agents prepared for you on this task, or on one part of its step. |

With `COFORMS_AGENT_KEY` set, every command runs as the agent, and the sign-in on the machine is not read.

```sh
coforms agent add "Desk helper" --may read,prepare --flow course-overload --days 30
COFORMS_AGENT_KEY=<key> coforms task prepare <id> --outcome approve --because overload_credits
coforms task show <id>
coforms task complete <id> --outcome approve --use-prepared
```

`task complete` and `task decide` record which prepared decision you had in front of you, and whether you decided as it says. `--use-prepared` takes its comment and its answers; you still name the outcome, and what you type wins.

## When you are away

[When somebody is away](away.md) explains what a stand-in may do.

| Command | Does |
|---|---|
| `coforms away set --from <day> --until <day> --stand-in <person> [--form <slug>]... [--note <text>]` | Names a person who acts for you from the first day to the last one, both included. A day is `YYYY-MM-DD` or `today`. A person is a full name or an id. Without `--form` it is for every form. |
| `coforms away show` | Your absences, and the people for whom you stand in. |
| `coforms away end [<id>]` | Ends the one that runs now, or the one that you name. What the stand-in decided stands. |

An administrator adds `--person <person> --reason <text>` to `set` and `end`, and `--person <person>` to `show`, to do it for somebody else.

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
