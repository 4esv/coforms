# CoForms: Stories

This document describes the golden paths of CoForms from the point of view of each person. Each story is an acceptance test. A requirement in `MVP.md` is done only when each story that cites it passes.

Each story has two layers:

1. **Engine path.** The story through the CLI and the HTTP API. This is the proof.
2. **Interface path.** The same story through the GUI. Each GUI step must map to engine steps. If a GUI step does not map, the GUI is incorrect.

The engine path passes before work on the interface path starts.

## Contents

1. [Rules](#rules)
2. [Test method](#test-method)
3. [Evidence](#evidence)
4. [Cast](#cast)
5. [Example flow](#example-flow)
6. [Part 1: Build](#part-1-build)
7. [Part 2: Submit and route](#part-2-submit-and-route)
8. [Part 3: Act on work](#part-3-act-on-work)
9. [Part 4: Know what happened](#part-4-know-what-happened)
10. [Traceability](#traceability)

## Rules

- Story IDs (`S01` and up) are permanent. Do not reuse them. A withdrawn story stays in this document with the label **Withdrawn**.
- Each acceptance criterion uses the form Given, When, Then. Each criterion becomes one or more automated tests in `stories/S<nn>-<slug>/`. The slug is in the story heading.
- **Measures** make a golden path measurable. CI checks the measures that it can check. The pilot checks the others.
- **Refs** cite the requirements and invariants of `MVP.md` that the story uses.
- Tests use `--json` output. The human-readable output in this document is an example.
- A story does not add scope. If a story needs something that `MVP.md` does not contain, amend `MVP.md` first.

## Test method

Stories are the center of the test suite. The golden path of each story is fixed. All other tests are controlled variations of it.

### Golden path

Each story has one executable scenario: `stories/S<nn>-<slug>/scenario.ts`. The scenario uses the public API. Its steps match the story: a person acts, then a condition must be true.

Golden paths are deterministic (I6). If a golden path is flaky, the engine or the scenario has a defect. Do not retry it until it passes.

The scenario runs in four modes. Where the modes overlap, the results must be equal.

| Mode | Execution |
|---|---|
| `api` | The scenario against the HTTP API. |
| `cli` | The same steps through the CLI with `--json`. |
| `dry` | The same steps as a dry run. The side-effect intents must equal those of `api` (I7). |
| `gui` | The same steps in a browser. This mode starts when the interface path exists. |

### Fuzzy paths

Variation operators generate fuzzy paths from each golden path. Do not write fuzzy tests by hand.

| Operator | Variation |
|---|---|
| Actor | Do each step as each person in the cast. The expected result comes from the scopes of that person: success, or an authorization failure. |
| Duplicate | Send each operation two times. Deliver each job two times. The end state does not change (I1, I3). |
| Race | Add a competing action by another person at each step: two claims, claim and takeover, edit and publish. |
| Fault | At each step boundary, stop the realtime connection, stop the worker, or restart the server. |
| Offline | Do the steps of a person without a connection. Refresh during the steps. Then reconnect. |
| Clock | Move the clock forward, move it back, or skew it, near deadlines and idle limits. |
| Data | Generate valid and invalid form data from the flow schema, with property-based generation. |
| Version | Publish a new definition version between two steps. |

### Oracles

The suite checks each run, golden or generated, in this order:

1. All invariants (I1 to I16) are true. This check does not depend on the variation.
2. The end state is equal to the golden end state, or to the deviation that the operator predicts. Examples: an authorization failure, or a refused takeover with the remaining time.
3. The timeline is consistent. Each state change has an attributed event. All events are in one global order.

### Failures

When a fuzzy run fails:

1. Minimize it to the smallest variation that fails.
2. Add it to the story as a named variant, for example `S10.v3: takeover races release`, with its own fixture.
3. The variant runs at each change, as the golden path does.

The suite grows from real failures. Each failure stays with the story that it broke.

### Coverage

Coverage is the matrix of story, operator and mode. The build writes it to `stories/MATRIX.md`. CI fails if:

- an in-scope requirement has no story and no requirement test,
- a story does not run under an operator that applies to it, or
- a matrix cell is skipped without a written reason in the story.

## Evidence

This table records where each story was done. Update it in the same pull request as the work. Use issue numbers (`#12`), test paths and commit hashes. A story is **Done** when both paths pass.

| Story | Engine issue | Engine tests | Engine commits | Interface issue | Interface commits | Status |
|---|---|---|---|---|---|---|
| S01 | #38, #258, #264 | stories/S01-publish-flow/scenario.test.ts, stories/S01-publish-flow/operators.test.ts, integration/cli.test.ts, integration/builder.test.ts | ad5ddca eac5f63 58750b7 | #224, #264 | fa4992c d086700 b7a73b7 28f960b | Done |
| S02 | #39 | stories/S02-grant-scopes/scenario.test.ts, stories/S02-grant-scopes/operators.test.ts, tools/allowed-outcomes.test.ts, interface/app/sharing.test.ts, integration/sharing-diff.test.ts, integration/teams.test.ts | 5383f8c e9b044d 565016a 1e92d7c | #264 | 55fe4ce 5b75e94 | Done |
| S03 | #40 | stories/S03-edit-text/scenario.test.ts, stories/S03-edit-text/operators.test.ts, tools/merge.test.ts, tools/diff.test.ts, server/draft-merge.test.ts, server/diff.test.ts, interface/app/diff.test.ts, integration/sharing-diff.test.ts | e436106 5808cdc 889e4a6 93615cd f668370 068d078 | #264 | 55fe4ce a7e4c4b e85bd21 b352063 28f960b | Done |
| S04 | #41 | stories/S04-add-field-live/scenario.test.ts, stories/S04-add-field-live/operators.test.ts, tools/diff.test.ts, server/diff.test.ts, integration/sharing-diff.test.ts | c38bb5e bc6b63a f668370 068d078 | #264 | 55fe4ce 6caf363 | Done |
| S05 | #42, #264 | stories/S05-skip-step/scenario.test.ts, stories/S05-skip-step/operators.test.ts, tools/dryrun.test.ts | 501e5e3 0f1dcbf | #264 | d086700 b7a73b7 28f960b | Done |
| S06 | #43 | stories/S06-start-submission/scenario.test.ts, stories/S06-start-submission/operators.test.ts, stories/S06-start-submission/gui.test.ts, stories/interface-shell/gui.test.ts | 7d0b973 f0acdb8 752a696 | #181, #262, #269 | 640d062 f9e809d f9e5224 a44312b 831f48e | Done |
| S07 | #44 | stories/S07-lose-connection/scenario.test.ts, stories/S07-lose-connection/operators.test.ts, stories/S07-lose-connection/gui.test.ts, interface/app/local.test.ts | 8d6bb33 | #262 | | Done |
| S08 | #45, #72, #264, #267 | stories/S08-route/scenario.test.ts, stories/S08-route/operators.test.ts, tools/dryrun.test.ts, stories/S08-route/deprovisioned.test.ts, tools/claim-live.test.ts, tools/deprovision.test.ts, server/deprovision.test.ts, integration/deprovision.test.ts, integration/identity.test.ts | c3d8025 27e0712 0d3e6c4 2c6f69a 4f9251d 5eefdd1 f562869 | #264 | b7a73b7 28f960b | Done |
| S09 | #46 | stories/S09-claim-approve/scenario.test.ts, stories/S09-claim-approve/operators.test.ts, stories/S09-claim-approve/gui.test.ts | 8888d67 98e561c 7ebabdc 0abfea9 | #269 | db9c85b 7fb6eb8 | Done |
| S10 | #47 | stories/S10-takeover/scenario.test.ts, stories/S10-takeover/operators.test.ts, tools/takeover-undo.test.ts, stories/S10-takeover/gui.test.ts | d165932 0f1c912 23a561a 7ebabdc 0abfea9 | #269 | db9c85b 7fb6eb8 | Done |
| S11 | #48 | stories/S11-send-back/scenario.test.ts, stories/S11-send-back/operators.test.ts, stories/S11-send-back/gui.test.ts | 981b365 07da674 7ebabdc 0abfea9 | #269 | db9c85b 7fb6eb8 | Done |
| S12 | #49, #264 | stories/S12-reminders-escalation/scenario.test.ts, stories/S12-reminders-escalation/operators.test.ts, tools/dryrun.test.ts, stories/S12-reminders-escalation/gui.test.ts | e85a55b 94a10c9 | #264, #269 | b7a73b7 28f960b ee9127c | Done |
| S13 | #50 | stories/S13-withdraw-cancel/scenario.test.ts, stories/S13-withdraw-cancel/operators.test.ts, stories/S13-withdraw-cancel/gui.test.ts | 0194b88 243cf21 7ebabdc 0abfea9 | #269 | db9c85b 7fb6eb8 | Done |
| S14 | #51 | stories/S14-find-status/scenario.test.ts, stories/S14-find-status/operators.test.ts, tools/step-skipped.test.ts, stories/S14-find-status/gui.test.ts | 4cb4d49 f7ca96e faaadba 17cebe9 7ebabdc 0abfea9 | #269 | db9c85b 7fb6eb8 | Done |
| S15 | #52 | stories/S15-investigate/scenario.test.ts, stories/S15-investigate/operators.test.ts, stories/S15-investigate/gui.test.ts | 2768a41 0c36f20 | #269 | ee9127c 4c0967d | Done |
| S16 | #53 | stories/S16-undo/scenario.test.ts, stories/S16-undo/operators.test.ts, stories/S16-undo/gui.test.ts | 5bf4a30 ec6ab98 9b79685 7ebabdc 0abfea9 | #269 | db9c85b 7fb6eb8 | Done |
| S17 | #293 | stories/S17-committee-sign-off/scenario.test.ts, stories/S17-committee-sign-off/operators.test.ts, tools/group-completion.test.ts, integration/group-completion.test.ts | 4c005dc 2c27ac1 | #290, #294 | 22d6166 7ca9029 | Interface in progress |
| S18 | none | stories/S18-reject-request/scenario.test.ts, stories/S18-reject-request/operators.test.ts, tools/outcome-transitions.test.ts, integration/outcomes.test.ts | 2bc0e0a c0a53b5 | #290 | 5135563 089b169 c2b7eb0 | Interface in progress |
| S19 | #315, #316 | stories/S19-agent-prepares/scenario.test.ts, stories/S19-agent-prepares/operators.test.ts, tools/agents.test.ts, tools/agent-table.test.ts, integration/agents.test.ts, integration/mcp.test.ts, tools/agent-stand-in.test.ts, integration/agent-stand-in.test.ts | b34c070 7e9f32e 73e7c3f 3e2a300 7f44940 | #315 | 7dd8ec5 | Interface in progress |
| S20 | #317 | stories/S20-review-in-parts/scenario.test.ts, stories/S20-review-in-parts/operators.test.ts, tools/step-parts.test.ts, integration/step-parts.test.ts, cli/parts.test.ts, integration/web-journey-purchase.test.ts, tools/parts-together.test.ts, integration/parts-together.test.ts | b4db9328 c0162c74 2e075dbc | #317 | 7c1299f3 e6b3d522 98e63b2e | Interface in progress |
| S21 | #318 | stories/S21-stand-in/scenario.test.ts, stories/S21-stand-in/operators.test.ts, tools/stand-in.test.ts, tools/agent-stand-in.test.ts, integration/absences.test.ts, integration/agent-stand-in.test.ts, interface/web/lib/away.test.ts | 90e1f4c6 a7bbf9fc 13c4c737 2d97365f 7919bcab | #318 | 6f1dbaae a0033779 | Interface in progress |

Status values: Not started, Engine in progress, Engine passes, Interface in progress, Done. S17 to S21 have their interface, but no `gui` suite drives it yet, so they are not Done.

Some requirements of MVP.md that no story cites have their evidence here.

| Requirement | Issue | Tests | Status |
|---|---|---|---|
| SE-6 | #84 | tools/connectors.test.ts, server/connectors.test.ts, integration/connectors.test.ts | Engine passes |
| SE-7 | #85 | tools/connector-calls.test.ts, server/sql.test.ts, integration/sql-connector.test.ts, integration/connectors.test.ts | Engine passes (SQL Server against a stand-in driver) |
| FM-6 | #79 | tools/connector-reads.test.ts, integration/connector-reads.test.ts | Engine passes |
| DR-2 | #88 | tools/dryrun.test.ts, integration/connector-reads.test.ts | Engine passes |
| FM-8 | none | tools/signature.test.ts, tools/signature-pad.test.ts, tools/pdf.test.ts, integration/signature.test.ts | Done |
| ID-7 | #291 | server/directory.test.ts, server/demoSignIn.test.ts, server/guard.test.ts, integration/demo-directory.test.ts | Done |
| VT-7 | #292 | tools/board.test.ts, interface/app/submissions.test.ts, integration/board.test.ts | Done |
| VT-8 | none | tools/comments.test.ts, interface/app/comments.test.ts, integration/comments.test.ts | Done |
| VT-9 | none | tools/performance.test.ts, tools/export.test.ts, interface/app/performance.test.ts, integration/performance.test.ts | Done |
| DX-5 | none | tools/authoring.test.ts, cli/flowtest.test.ts | Done |
| DX-6 | none | tools/flow-cases.test.ts, cli/flowtest.test.ts | Done |
| AG-6 | #316 | mcp/protocol.test.ts, mcp/stdio.test.ts, mcp/schema.test.ts, mcp/tool.test.ts, mcp/guide.test.ts, server/mcp.test.ts, server/check.test.ts, tools/check.test.ts, integration/mcp.test.ts | Done |

## Cast

The cast are people, not roles. Their grants give their capabilities.

| Person | Situation | Grants (example) |
|---|---|---|
| Dana | Developer. Maintains CoForms at the institution. | `org.grants`, `org.connectors`, `org.teams`, `org.impersonate`, and `flow.build` on all flows |
| Priya | Department coordinator. Owns the overload flow. | On `course-overload`: `flow.edit`, `flow.dryrun`, `instance.read`, `instance.timeline`, `task.reassign` |
| Sam | Student. | `instance.start` on `course-overload`, through the group `All-Students` |
| Dr. Okafor | Advisor of Sam. | Target of step `advisor` by field. `step.outcome:approve` and `step.outcome:send_back` on that step. |
| Dr. Lin | Chair of Computer Science. | Member of `CS-Chairs`. `step.outcome:approve` and `step.outcome:send_back` on step `chair`. |
| Lee, Ana | Registrar staff. Peers. | Members of team `registrar-office`. `step.outcome:approve` and `step.outcome:reject` on step `registrar`. |
| Jordan | Registrar reviewer. | Member of `registrar-office`. `step.outcome:send_back` only. Jordan is a reviewer, not an approver. |

## Example flow

All stories use one flow, so that they share fixtures.

**`course-overload`**: a student asks for permission to take more credits than the standard limit.

| Step | Targets | Notes |
|---|---|---|
| `request` | `starter` | Sam fills in the form. |
| `advisor` | `field:advisor` | Approve or send back. |
| `chair` | group `CS-Chairs` | Skipped when `overload_credits <= 2`. |
| `registrar` | team `registrar-office` | Approve or reject. Takeover is allowed after 4 hours of idle time. |

## Part 1: Build

### S01: Create and publish a flow (`publish-flow`)

> As Dana, I want to define a flow as a file, test it and publish it, so that a new process starts without the GUI.

**Engine path**

```sh
coforms login                                   # SSO device flow
coforms flow init course-overload               # writes course-overload.flow.json in canonical form
# edit the file
coforms flow validate course-overload.flow.json # schema, rule compilation, target resolution
coforms flow push course-overload.flow.json     # file differences become operations on the draft
coforms flow dry-run course-overload --data fixtures/sam.json --as sam --as okafor --as lee
coforms flow publish course-overload            # version 1, hash a1b2c3
```

**Interface path.** Dana creates the flow in the builder. She adds sections, fields and steps. She does a dry run from the builder toolbar. She publishes.

**Acceptance**

- Given a valid file, when Dana pushes it, then the draft definition is equal to the file. A pull gives an identical file, byte for byte.
- Given an invalid file, when Dana validates it, then the command exits with a non-zero code, names each error by path, and changes nothing on the server.
- Given a draft, when Dana publishes, then an immutable version with a content hash exists. The change feed shows "Dana published v1".
- Given a published version, when Dana pushes more changes, then instances in progress stay on v1.

**Measures.** A developer who reads the documentation for the first time goes from `init` to a published two-step flow in less than 10 minutes. `push` and `validate` each take less than 2 seconds.

**Refs.** ID-1, DF-1, DF-2, DF-4, DR-1, DR-5, DX-3, VT-6, I9, I14

### S02: Grant access by scope (`grant-scopes`)

> As Dana, I want to give each person the correct abilities, so that reviewers cannot approve and coordinators cannot rebuild flows.

**Engine path**

```sh
coforms grant add group:All-Students   instance.start         flow:course-overload
coforms grant add user:lee             step.outcome:approve,step.outcome:reject flow:course-overload/step:registrar
coforms grant add user:ana             step.outcome:approve,step.outcome:reject flow:course-overload/step:registrar
coforms grant add group:CS-Chairs      step.outcome:approve,step.outcome:send_back flow:course-overload/step:chair
coforms grant add user:jordan          step.outcome:send_back flow:course-overload/step:registrar
coforms grant add user:priya           flow.edit,flow.dryrun,instance.read,instance.timeline,task.reassign flow:course-overload
coforms grant list flow:course-overload
```

**Interface path.** The flow has a Sharing panel. Presets such as "Approver" fill in scopes. The panel shows the stored result as a list of scopes.

**Acceptance**

- Given Jordan has only `step.outcome:send_back` on the registrar step, when Jordan claims a registrar task, then the only available outcome is Send back. An API request to approve returns 403.
- Given a grant made through a GUI preset, when the API lists grants, then only scopes show.
- Each grant change shows in the change feed, with an author and a time.

**Measures.** One CLI command or one panel answers "Who can approve at the registrar step?". Nobody reads code.

**Refs.** AC-1 to AC-4, VT-6, I8, I14

### S03: Edit the text of a form (`edit-text`)

> As Priya, I want to correct a typing error and add a dropdown option, so that I do not need a ticket for Dana.

**Engine path**

```sh
coforms flow pull course-overload
# edit a label and add an option
coforms flow push course-overload.flow.json
coforms flow publish course-overload   # allowed: edit-class changes only
```

**Interface path.** Priya opens the builder. Structural controls are disabled for her. She edits the label in place and adds the option. If Dana is in the flow, Priya sees the cursor of Dana. Priya publishes.

**Acceptance**

- Given Priya has `flow.edit` and not `flow.build`, when she changes a label or an option, then the push succeeds.
- Given the same grants, when her push adds a field, then the engine rejects it. The message names the structural change and the necessary scope.
- Given Priya and Dana edit the same draft at the same time, then nobody is blocked. Each sees the changes of the other live. The version difference shows the author of each change.

**Measures.** A label change takes less than 2 minutes, from builder open to publication. No edit by Priya or Dana is lost.

**Refs.** DF-3, DF-5, DF-6, RT-2, D2, A1, I1, I14

### S04: Add a field while submissions are in progress (`add-field-live`)

> As Dana, I want to add a required field to a live flow, so that the process can change and drafts do not break.

**Engine path**

```sh
# add the required field reason_category to the request step
coforms flow push course-overload.flow.json
coforms flow diff course-overload --from v1 --to draft
coforms flow publish course-overload   # version 2
```

**Interface path.** Dana adds the field and publishes. Sam has an open draft on v1. He sees a notice: "This form changed. One new field needs your answer."

**Acceptance**

- Given instances that were submitted on v1, when v2 is published, then they continue on v1 with no change.
- Given a draft on v1 that is not submitted, when Sam opens it again, then it moves to v2. It keeps each value that fits. It highlights the new required field. It shows each value that does not fit, and does not delete it.
- The difference from v1 to v2 shows the new field.

**Refs.** DF-2, DF-6, RT-6, A7

### S05: Skip a step when a condition is true (`skip-step`)

> As Dana, I want the chair to skip small overloads, so that chairs see only the requests that need them.

**Engine path**

```json
{ "key": "chair", "targets": [{ "group": "CS-Chairs" }],
  "skipWhen": { "<=": [{ "var": "overload_credits" }, 2] } }
```

```sh
coforms flow dry-run course-overload --data fixtures/overload-2.json   # chair: skipped
coforms flow dry-run course-overload --data fixtures/overload-4.json   # chair: active
```

**Interface path.** The step settings have a condition builder: "Skip this step when [Overload credits] [≤] [2]". The dry-run panel shows the skipped step in grey, with the reason.

**Acceptance**

- Given `overload_credits = 2`, when the advisor approves, then the instance goes directly to `registrar`. The timeline records "chair skipped: overload_credits ≤ 2".
- Given `overload_credits = 4`, then `chair` becomes active.
- Dry run and live give the same routing for both fixtures.

**Refs.** WF-1, FM-5, DR-1, I6, I7, I13

## Part 2: Submit and route

### S06: Start a submission (`start-submission`)

> As Sam, I want to open the form link, fill it in and submit it, so that my request starts and I know that it arrived.

**Engine path**

```sh
coforms instance start course-overload --data fixtures/sam.json   # creates a draft
coforms instance submit <id>
coforms instance show <id>   # state: in progress; step: advisor; holder: Dr. Okafor (unopened)
```

**Interface path.** Sam opens a link while he is not signed in. SSO signs him in and returns him to the form. As he types, each field shows "Saved on this device", then "Synced". He submits. The step tracker shows "Waiting for Dr. Okafor. Not opened."

The `gui` path of the scenario covers the whole story: the start page is local first (RT-3), so the first change starts the draft, each later change is one draft edit and Save draft sends the values once more, with each field showing "Saved on this device", then "Synced" (I15); the draft page submits, and the tracker shows the advisor step waiting, not opened. The engine path posts the same start, edits and submit as client intents (ADR 0010, ADR 0014, #256, #262).

**Acceptance**

- Given Sam is not signed in, when he opens the link, then SSO signs him in and he returns to the same form. The engine never creates an anonymous draft.
- Given Sam does not have `instance.start`, then he sees "You cannot start this form" and the name of the flow owner. He does not see an empty form.
- After submission, the outbox contains an assignment email to Dr. Okafor, in the same transaction. Its status is visible.

**Measures.** From link to submission, there are no screens other than SSO and the form. Submissions without sign-in: 0.

**Refs.** ID-2, ID-3, RT-3, SE-1, VT-2, FM-7, I2, I15

### S07: Lose the connection during fill-in (`lose-connection`)

> As Sam, on a bad day with no signal, I want my typing to survive network loss and accidental refreshes, so that I never fill in a form two times.

**Engine path (simulation test).** Apply operations. Stop the transport. Apply more operations locally. Reconnect. Send all operations again. The server state must equal the local state, with each operation applied one time.

**Interface path.** The connection indicator changes from live, to degraded, to offline. Sam continues to type. Fields show "Saved on this device". He refreshes and all data is there. He submits while offline. He sees "Will submit when you are back online". The connection returns and the submission completes.

**Acceptance**

- Given 50 edits made offline, when the connection returns, then all 50 edits arrive at the server, each one time.
- Given a refresh while offline, then the form loads from local encrypted storage in less than 1 second.
- Given Sam signs out on a shared computer, then the local draft is deleted. The server copy stays, if it was synchronized.
- Given the server rejects an offline submission when it arrives, then Sam sees the reason and the draft is complete.

**Refs.** RT-1, RT-3, RT-4, RT-5, I1, I11, I15, I16

**Modes.** The `cli` cell is skipped. The engine path is a transport simulation, and the CLI has no transport to interrupt.

### S08: Route to the correct people (`route`)

> As Dana, I want each task to go to real, current people, so that no task waits for a person who left or does not exist.

**Engine path**

```sh
coforms flow dry-run course-overload --data fixtures/sam.json --explain-routing
# advisor   → field:advisor          → user:okafor (resolved at creation)
# registrar → team:registrar-office  → lee, ana, jordan (resolved live)
```

**Interface path.** For each step, the dry-run panel shows who gets the task and why.

**Acceptance**

- Given `field:advisor` names a deprovisioned user, when the step starts, then the task goes to the Unroutable queue. Priya gets an alert in less than 5 minutes. The timeline gives the reason.
- Given Ana joins `registrar-office` while a registrar task is open, then the task shows in her Available tab. No publication is necessary.
- Each instance records the resolved assignees and the membership snapshot at the time of resolution.

**Refs.** AS-1, AS-4, AS-5, ID-4, ID-5, I10, I13

## Part 3: Act on work

### S09: Claim and approve (`claim-approve`)

> As Lee, I want to see the work available to my team, claim one task and approve it, so that work moves and nobody is locked out.

**Engine path**

```sh
coforms task list --available
coforms task claim <task>
coforms task complete <task> --outcome approve --comment "Within policy"
```

**Interface path.** The Available tab of Lee shows the task as unopened. To open the task does not claim it. Ana can open it at the same time. She sees "Lee is viewing". Lee selects Claim, then Approve.

**Acceptance**

- Given Lee and Ana both open the task, then nobody is blocked from viewing.
- Given both select Claim at the same time, then exactly one claim succeeds. The other person sees "Claimed by Lee just now" and, if the step allows it, a Take over action.
- Given Lee has a stale view, when he completes the task, then the version check rejects it and asks him to refresh. There is no second approval.

**Measures.** An approval takes 3 interactions or fewer from the inbox.

**Refs.** AS-2, AC-4, RT-2, VT-1, I5, I8

### S10: Take over from a peer on vacation (`takeover`)

> As Ana, I want to take a task that Lee claimed before his vacation, so that the student does not wait a week and no administrator must help.

**Engine path**

```sh
coforms task show <task>          # claimed by lee, idle 2 days; takeover: allowed after PT4H
coforms task takeover <task> --reason "Lee is out until 10/19"
```

**Interface path.** The task shows "Claimed by Lee. Idle 2 days." Ana selects Take over and types a reason. The task is now hers. Lee gets a notification.

**Acceptance**

- Given the step allows takeover after 4 hours of idle time, and Lee is idle for longer, then the takeover by Ana succeeds. No administrator is necessary.
- Given Lee was active 10 minutes ago, then the engine refuses the takeover and shows the remaining time.
- The timeline records who took the task, from whom, when and why. Lee gets a notification.
- Lee, or Priya with `task.reassign`, can undo the takeover.

**Measures.** Administrator actions necessary to move work between peers: 0.

**Refs.** AS-3, WF-5, A1, A2, I14

### S11: Send back for revision (`send-back`)

> As Dr. Okafor, I want to send the request of Sam back with a note, so that he can correct it and does not start again.

**Engine path**

```sh
coforms task complete <task> --outcome send_back --to request --comment "Attach your degree audit"
coforms instance show <id>   # step: request (revision 2); holder: sam
```

**Interface path.** Dr. Okafor selects Send back, selects the step and writes a note. Sam gets an email. The request shows in his inbox, with the note above the form. When he submits again, Dr. Okafor sees revision 1 and revision 2 in the timeline.

**Acceptance**

- Given a send back without a comment, then the engine rejects it.
- Given Sam submits again, then the instance goes to `advisor` again. The timeline shows both revisions.
- Jordan can send back at the registrar step. Jordan cannot approve (see S02).

**Refs.** WF-2, WF-3, AC-4, SE-2

### S12: Reminders and escalation (`reminders-escalation`)

> As Priya, I want stuck tasks to remind people and then escalate, so that no task waits in silence.

**Engine path**

```sh
coforms flow dry-run course-overload --data fixtures/sam.json --advance P1D   # reminder captured
coforms flow dry-run course-overload --data fixtures/sam.json --advance P3D   # escalation adds CS-Chairs
```

**Interface path.** The dry-run panel shows a simulated clock. The reminder and the escalation email show in the preview inbox. In live, the step tracker shows "Due Friday. Reminder sent Wednesday."

**Acceptance**

- Given a reminder interval of 1 day, when 1 simulated day passes, then exactly one reminder is captured.
- Given the worker stops and restarts near the deadline, then the escalation fires exactly one time.
- Given the task completes before the deadline, then its pending timers are cancelled in the same transaction.

**Refs.** SE-3, SE-4, SE-5, DR-3, DR-4, I2, I3, I7

### S13: Withdraw or cancel a submission (`withdraw-cancel`)

> As Sam, I want to withdraw a request that I do not need. As Priya, I want to cancel a request that is not valid. In both cases, all involved people must know.

**Engine path**

```sh
coforms instance withdraw <id> --reason "Dropped a class"     # Sam, own instance
coforms instance cancel <id> --reason "Duplicate of #4411"    # Priya, instance.cancel
```

**Interface path.** Sam has a Withdraw button on his own instance. Priya has a Cancel action. Both ask for a reason.

**Acceptance**

- Given a withdrawal, then open tasks close, pending timers are cancelled, and current holders get a notification.
- Given Sam tries to cancel the instance of another person, then the request returns 403.
- A person can undo a withdrawal or a cancellation within the undo period of the flow. The undo restores the previous step and holder, as a compensating event.

**Refs.** WF-4, WF-5, AC-1, AC-5, SE-5, I4

### S17: A committee signs off (`committee-sign-off`)

> As Dr. Lin, I want each member of the committee to record a decision on the same request, so that a request passes only when all of us approve it and nobody waits for a turn.

The step `committee` names Dr. Lin, Lee and Ana, and its completion policy is `"all"`. In this story it follows the request form.

**Engine path**

```sh
coforms task list
coforms task decide <task> --outcome approve --comment "The advisor supports it"
coforms undo <event-id> --instance <id> --reason "I have not read the transcript yet"
coforms task decide <task> --outcome approve
```

**Interface path.** The My tasks tab of each member shows the request until that member decides. The page has no Claim. It shows who decided, what they chose, and who still has to decide.

**Modes.** The `gui` cell is skipped. The page offers the decision (#290), but the browser suite does not drive it yet. The engine path and the integration test are the proof.

**Acceptance**

- Given three members, when two of them approve, then the step stays open and names the third. When the third approves, then the step is complete.
- Given a member rejects the request, then the instance moves at once, whoever has not decided.
- Given two members decide at the same time, then both decisions are on the log and exactly one of them completes the step.
- Given a member sends the same decision again, then nothing changes.
- Given the step is open, when a member undoes their own decision, then they can decide again and the other decisions stay.
- Given the policy needs a number of approvals and fewer people resolve, then the task is in the Unroutable queue and the flow owner gets an alert.
- Given a member is deprovisioned, then the step does not wait for them.
- A dry run shows the policy and who must decide.

**Refs.** AS-7, WF-2, WF-5, SE-3, ID-5, I1, I5, I7, I10, I13

### S18: A request is rejected (`reject-request`)

> As Dr. Okafor, I want a rejection to end the request, so that nobody after me works on it and the student knows at once that the answer is no, and why.

The step `advisor` lists `reject` with `"transitions": { "reject": { "end": "rejected", "comment": "required" } }`.

**Engine path**

```sh
coforms flow validate course-overload.flow.json
coforms task complete <task> --outcome reject --comment "Not enough credits left"
coforms undo <event-id> --instance <id> --reason "I meant another request"
coforms task complete <task> --outcome reject --comment "Five credits over is more than your plan allows"
coforms instance show <id>
```

**Interface path.** Dr. Okafor chooses Reject, and the page asks for a comment. The page of the request then says Rejected, by whom, on which step and why. The list and the board count it as rejected and not as done.

**Modes.** The `gui` cell is skipped. The engine path and the unit tests of the page are the proof until the browser suite drives a rejection.

**Acceptance**

- Given the request is on the step `advisor`, when Dr. Okafor rejects it, then the request is done with the result `rejected`, the steps after stay not reached, and nobody gets a task.
- Given the outcome requires a comment, when the actor gives none, then the engine refuses it and nothing changes.
- Given the request was rejected, then Sam reads who rejected it and why, and gets an email with the comment.
- Given the undo period runs, when Dr. Okafor undoes the rejection, then the step is open again with the same holder and the log keeps both events.
- Given the same operation arrives twice, then the request ends once.
- Given a step lists `reject` and says nothing about it, then a rejection goes to the next step as before, and `coforms flow validate` warns.
- A dry run shows where each outcome leads.

**Refs.** WF-2, WF-3, WF-5, SE-2, VT-2, VT-3, DR-1, I1, I4, I6, I7

### S19: An agent prepares, a person decides (`agent-prepares`)

> As Lee, I want my assistant to read the open requests and prepare each decision with its reasons, so that I decide faster and the decision is still mine.

Lee makes a key for the agent "Desk helper". It may read and prepare on `course-overload` for 30 days.

**Engine path**

```sh
coforms agent add "Desk helper" --may read,prepare --flow course-overload --days 30   # prints the key once
COFORMS_AGENT_KEY=<key> coforms task prepare <task> --outcome approve \
  --comment "Within the limit of the program" --because overload_credits --because advisor_note
COFORMS_AGENT_KEY=<key> coforms task complete <task> --outcome approve                # refused: AG-3
coforms task show <task>                                                              # shows who prepared what, and why
coforms task complete <task> --outcome approve
coforms agent end "Desk helper"
```

**Interface path.** The request shows "Prepared by Desk helper, for you" above the decision, with the outcome, the comment and links to the answers it rests on. Lee uses it, changes it or sets it aside. The history says who prepared and who decided. The page Agents lists each key, when it last acted and what it did.

**Modes.** The `gui` cell is skipped. The interface path comes after the engine path.

**Acceptance**

- Given a key without a permission, when the agent uses it, then the engine refuses, and the answer names what the key may do.
- Given Lee loses a grant, then the agent loses it at the same moment.
- Given any key, when the agent sends an outcome, a decision, a send back, a signature, a publication, a grant, a takeover or an undo, then the engine refuses it and nothing changes.
- Given a prepared decision, then the step, its holder and its due time are unchanged, and only the people who can take the task read it.
- Given a prepared decision, when Lee decides, then the event names Lee as the actor, and records which prepared decision was there and whether Lee changed it.
- Given an answer changes after the preparation, then the prepared decision shows as out of date.
- Given the key ended, its date passed, or Lee was deprovisioned, then the next call answers 401.
- Given the same preparation arrives twice, then the task has it once.
- Each event that an agent made names the person and the agent in the timeline, the audit log and the CSV file.

**Refs.** AG-1 to AG-6, AC-1, AC-4, WF-2, I1, I4, I8, I14, I16

### S20: Several offices review at the same time (`review-in-parts`)

> As Priya, I want finance, the advisor and the registrar to read a request at the same time, so that it waits for the slowest one and not for the sum of them.

The step `review` has the parts `advisor`, `finance` and `registrar`. `finance` applies only when `overload_credits > 4`.

**Engine path**

```sh
coforms task list
coforms task decide <task> --part finance --outcome approve
coforms task decide <task> --part advisor --outcome approve
coforms instance show <id>       # review: 2 of 3 parts approved, waits for registrar
coforms task decide <task> --part registrar --outcome approve
```

**Interface path.** The path of the request shows one step with a line for each part: who decides, since when, and what came of it. The builder adds a part to a step, and the diagram draws the parts side by side.

**Modes.** The `gui` cell is skipped. The interface path comes after the engine path.

**Acceptance**

- Given three parts, when two have approved, then the step stays open and names the third and its people.
- Given the last part approves, then the step is complete one time.
- Given a part does not apply, then it is skipped with its reason, and the step does not wait for it.
- Given no part applies, then the step is skipped as a step is.
- Given one part sends the request back, then it moves at once, and the parts that have not decided lose the task.
- Given two parts decide at the same moment, then both decisions are on the log and exactly one completes the step.
- Given a person is in two parts, then each part has its own decision of that person.
- Given nobody resolves for one part, then the task is in the Unroutable queue, the owner gets an alert, and the other parts can still decide.
- Given the step is open, when a person undoes their decision, then only their part opens again.
- A dry run shows each part, who decides, and which ones do not apply.

**Refs.** WF-6, AS-7, WF-2, WF-3, WF-5, VT-2, SE-3, I1, I5, I7, I10, I13

### S21: Someone acts while a person is away (`stand-in`)

> As Dr. Okafor, I want Dr. Lin to decide on my requests while I am on leave, so that no student waits for me to come back.

**Engine path**

```sh
coforms away set --from 2026-07-01 --until 2026-07-14 --stand-in lin
coforms away show
coforms task list --json         # as Dr. Lin: the tasks of Dr. Okafor, marked "for Dr. Okafor"
coforms task complete <task> --outcome approve
coforms away end
```

**Interface path.** Dr. Okafor sets the period and the stand-in under Preferences. Dr. Lin sees the tasks in the inbox with "for Dr. Okafor". The request says "Dr. Lin approved this for Dr. Okafor".

**Modes.** The `gui` cell is skipped. The interface path comes after the engine path.

**Acceptance**

- Given the period runs, then the open and the new tasks of Dr. Okafor also go to Dr. Lin, who gets the email.
- Given Dr. Lin decides, then the event names Dr. Lin as the actor and Dr. Okafor as the person they stood in for.
- Given the period has not started or is over, then Dr. Lin does not see the tasks and cannot decide.
- Given Dr. Okafor comes back early and ends it, then the open tasks are only theirs again. Decisions that were made stand.
- Given Dr. Lin is away too, then the tasks do not go to the stand-in of Dr. Lin.
- Given Dr. Lin started the request, then Dr. Lin cannot decide on it for Dr. Okafor.
- Given a group step that has both of them, then Dr. Lin decides once for themselves, and their decision does not count for Dr. Okafor.
- Given Dr. Lin is deprovisioned, then the period stays, nobody stands in, and Dr. Okafor and the administrator get a message.
- Given a person who is not Dr. Okafor and does not hold `org.grants`, when they set a stand-in for Dr. Okafor, then the engine refuses.

**Refs.** AS-8, AS-1, AS-3, AS-4, AC-4, SE-2, I1, I6, I8, I13, I14

## Part 4: Know what happened

### S14: Find the status of a submission (`find-status`)

> As Sam, I want to see where my request is and what it waits for, so that I do not need to send emails.

**Engine path**

```sh
coforms instance show <id>
# step 3 of 4: registrar. Claimed by Ana 2 hours ago. Due Thursday.
```

**Interface path.** Each row of Started by me has a status line. The instance page has a step tracker. It shows each step as not reached, unopened, opened, completed, skipped or sent back.

**Acceptance**

- The status line shows the difference between "Waiting to be opened" and "Opened, in progress".
- Skipped steps show the reason.
- Sam sees the status. He does not see restricted fields, nor the notes of a step that keeps them with the people who decide.

**Measures.** In the pilot, "Where is it?" support requests decrease by 80% from the baseline.

**Refs.** VT-1, VT-2, VT-3, VT-4, I8

### S15: Investigate a problem (`investigate`)

> As Dana, when a user reports a problem, I want to see what changed and when, next to what occurred, so that I can find the cause myself.

**Engine path**

```sh
coforms instance timeline <id> --with-changes
# 15:12  dana    flow course-overload: edited routing for step registrar (v4 to v5)
# 15:20  system  instance 4412: task registrar to Unroutable (team empty)
coforms flow diff course-overload --from v4 --to v5
```

**Interface path.** The instance timeline has the toggle "Show changes to this flow". It puts configuration changes between the instance events, in strict order. Each change links to its difference.

**Acceptance**

- Instance events and configuration changes share one global order. No two entries have an ambiguous order.
- Each change that affects behavior shows with its author: definition, grant, team, connector, template.
- Connector calls show with operation, time and outcome. They never show response bodies.

**Refs.** DF-6, VT-5, VT-6, I4, I13, I14

### S16: Undo a mistake (`undo`)

> As Lee, I want to undo an approval that I made on the wrong request, so that one wrong click does not damage the semester of a student.

**Engine path**

```sh
coforms log --instance <id> --limit 5
coforms undo <event-id> --reason "Approved the wrong request"
```

**Interface path.** A notification shows "Approved. Undo." After the notification closes, Undo stays available in the timeline, for the period that the flow allows.

**Acceptance**

- Undo adds a compensating event. The original event stays in the log.
- Side effects that already occurred, such as a sent email, are not reversed. The timeline marks them "Already sent". The undo notifies the affected people.
- If the instance passed a point that the flow marks as final, the engine refuses the undo and gives the reason.

**Refs.** WF-5, A2, I4, D6

## Traceability

The build generates `stories/MATRIX.md` from the Refs lines in this document. CI fails if an in-scope requirement in `MVP.md` has no story and no requirement test, or if a story cites an unknown ID.
