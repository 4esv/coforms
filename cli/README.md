# CLI

The `coforms` command (MVP.md 9.1, DX-3). Command groups: `login`, `flow`, `grant`, `instance`, `task`, `agent`, `undo`, `log`. `coforms mcp` gives an AI assistant the tools of a server ([docs/mcp.md](../docs/mcp.md)). Each command accepts `--json`. Command names, flags, exit codes and `--json` output are a public surface.

The CLI uses only the public HTTP API (I12), through the client generated from `api/openapi.yaml` (DX-4). It holds no state transition and no authorization: it reads what it needs from the server, posts one client intent (ADR 0010) and reports what the engine answered. The exit code is 0 on success and 1 on a refusal or a bad command line; with `--json` a refusal is `{ "ok": false, "error": "<reason>" }`.

## Sign in

```sh
coforms login --server https://forms.example.edu              # SSO device flow: open the URL, confirm the code
coforms login --server https://forms.example.edu --username sam --password secret   # the local directory (ID-6), for scripts
coforms logout
```

`login` asks the server which identity provider and client to use (`GET /api/v1/auth/cli`), signs in through the OAuth 2.0 device authorization flow, and stores the credential per server with its refresh token in `$COFORMS_CREDENTIALS`, else `$XDG_CONFIG_HOME/coforms/credentials.json`, else `~/.config/coforms/credentials.json` (owner-readable only). A stale credential is refreshed before a command uses it. The server of a command is `--server <url>`, else `$COFORMS_SERVER`, else the server of the last sign-in.

## Flows (S01, S03, S04)

```sh
coforms flow init course-overload                 # writes course-overload.flow.json in canonical form
coforms flow validate course-overload.flow.json   # schema and rule compilation; changes nothing
coforms flow test                                 # the cases beside each flow file, without a server
coforms flow types course-overload                # TypeScript types of its values
coforms flow push course-overload.flow.json       # the file becomes the draft (creates the flow on the first push)
coforms flow pull course-overload                 # writes the draft as the canonical file, byte for byte
coforms flow diff course-overload --from 1 --to draft
coforms flow publish course-overload              # version n+1, with its content hash
coforms flow dry-run course-overload --data fixtures/sam.json               # the draft: the route, who each step goes to, the inbox
coforms flow dry-run course-overload --data fixtures/sam.json --version 1 --advance P1D   # a version, one simulated day on (DR-4)
coforms flow dry-run course-overload --data fixtures/sam.json --as user:sam  # as another person: needs org.impersonate, recorded (DR-5)
```

`push`, `pull`, `publish`, `diff` and `dry-run` go to the server once one is configured. Without a server they work on the local `.coforms/<slug>.json` store, so a definition can be drafted and dry-run offline (`--as` then names the starter only). `init` and `validate` are file-based.

## Grants (S02)

```sh
coforms grant add user:lee step.outcome:approve,step.outcome:reject flow:course-overload/step:registrar
coforms grant list flow:course-overload
coforms grant revoke user:lee step.outcome:reject flow:course-overload/step:registrar
```

A grant needs `org.grants` on `org` or `flow.grant` on the resource; `list` reads the grants of a flow and its steps.

## Instances (S06, S13, S14, S15)

```sh
coforms instance start course-overload --data fixtures/sam.json   # a private draft; prints the id
coforms instance edit <id> --data more.json
coforms instance submit <id>                                      # validates the form and routes it
coforms instance show <id>                                        # the status line and the step tracker
coforms instance timeline <id> [--with-changes]                   # the events, with the flow's changes (instance.timeline)
coforms instance withdraw <id> --reason "Dropped a class"         # the starter
coforms instance cancel <id> --reason "Duplicate of #4411"        # instance.cancel
coforms instance undo <id>                                        # undo a withdrawal or a cancel within the undo period
```

## Tasks (S09, S10, S11)

```sh
coforms task list --available | --mine | --started
coforms task claim <id>
coforms task complete <id> --outcome approve [--data values.json] [--comment "Within policy"]
coforms task complete <id> --outcome approve --set approval="signed:Ingrid Soto"  # sign a signature field (FM-8)
coforms task complete <id> --outcome send_back --to request --comment "Attach your degree audit"
coforms task takeover <id> --reason "Lee is out until 10/19"
coforms task release <id> [--reason "..."]
coforms task reassign <id> --to user:ana --reason "Ana knows the case"
```

## Agents (S19)

```sh
coforms agent add "Desk helper" --may read,prepare --flow course-overload --days 30   # prints the key once
export COFORMS_AGENT_KEY=<key>                                    # from here the CLI is the agent
coforms task prepare <id> --outcome approve --comment "Within the limit" --because overload_credits --because advisor_note
unset COFORMS_AGENT_KEY                                           # and here the person again
coforms task show <id>                                            # who prepared what, and why
coforms task complete <id> --outcome approve [--use-prepared]     # the person decides
coforms task set-aside <id>                                       # or drops what was prepared
coforms agent activity "Desk helper"                              # what it did
coforms agent end "Desk helper"
```

`--because` with one word is the key of a field; with more it is a sentence. A key cannot decide, whatever it may do ([docs/agents.md](../docs/agents.md)).

## When you are away (S21)

```sh
coforms away set --from 2026-07-01 --until 2026-07-14 --stand-in "Dana Lin" [--form purchase] [--note "Call me about the lab"]
coforms away show
coforms away end
coforms away set --person "Ruth Okafor" --reason "On leave" --from today --until 2026-07-14 --stand-in "Dana Lin"
```

## Undo and the log (S16)

```sh
coforms log --instance <id> --limit 5
coforms undo <event-seq> --instance <id> --reason "Approved the wrong request"
```

`log` shows the events the signed-in person may read (I8); `undo` appends a compensating event for the latest action on the instance and never rewrites the original.

## Service commands (ADR 0011)

`init`, `serve`, `migrate`, `worker`, `admin`, `seed` and `doctor` run the installation; see `coforms help`.

```sh
coforms admin sync                       # one directory synchronization pass (ID-5)
coforms admin deprovision <user-id>      # through the server; needs org.grants
```

`admin sync` reads every known account from the directory once: it records changed group membership, deprovisions a disabled or deleted user, with their tasks back in the pool, and provisions a re-enabled user again. The worker runs the same pass every `directory.syncSeconds` (`COFORMS_DIRECTORY_SYNC_SECONDS`, 300 by default; 0 disables it). `admin deprovision` disables the account in the identity provider and releases every task the person holds with the reason "<user> was deprovisioned" on the timeline (ID-5, WF-5); it answers what it released.
