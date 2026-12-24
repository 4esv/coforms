# Build a form

<!-- description: Design a flow in the browser with CoForms's multiplayer builder: steps, sections, fields and conditions, sharing with presets, a dry run with a simulated clock, the version difference, and publishing. -->

The builder is where a flow is designed in the browser. It edits the draft of one flow, and nothing reaches the people who fill it in until you publish. Open it with **Edit the form** on the Forms page, or at `/?flow=<slug>&builder=1`.

## Make a new form

People see a **form**; the API, the CLI and these pages call the same thing a flow. Choose **New form** on the Forms page (`/?new=1`), name it, and pick what to start from: blank, a request with one approval, a request with a review and an approval, or a report. The end of its link follows the title; **Change** sets your own before the form exists. The later steps go to the person who starts it until you choose who acts. You hold `flow.build` on a form that you make.

## The canvas

<picture>
  <source srcset="assets/builder-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/builder-light.webp" alt="The builder on a desktop with the travel request: three steps in a row in their own colours, the form of the chosen step below, and its settings beside it." width="1360" height="860">
</picture>

The steps stand in a row, each as a sheet in its own colour with who acts, the buttons, when it is skipped and who must decide. Choose a sheet to see its form below, as the person who fills it in sees it. Edit the words of a field where they stand, add a field from the palette of seventeen, and move a field by its handle or with its buttons. Drag a sheet with the mouse to move its step, or use the arrows of the step. A field and a step can be duplicated. The settings of the field, the step or the form stand beside the canvas; on a phone they open as a sheet, and the menu beside **Publish** holds the other commands.

Select a field and press Ctrl or Cmd and C to copy it, then paste it into any step, also of another form. Choose **Keyboard** in the menu, or press `?`, for every key.

**Preview** shows the form of each step as the person you pick would see it: what they fill in, what they only read, which steps they get, and how the rules follow the answers you type. It sends nothing.

Edits save by themselves after a short pause. The line under the title always says what is true: Saving, Saved, Offline or Conflict. **Undo** (Ctrl or Cmd and Z) and **Redo** take back your own edits and leave what others did since. Nothing reaches the people who fill in the form until you publish.

## Steps

Each step has a key, its targets, its outcomes and its form. Add a step, move it, or remove it. That needs the scope `flow.build`. A person who holds only `flow.edit` can change labels, help text, option lists and email copy.

For each step the settings panel sets:

- **Name**: one or two words. The API and the file use it as the key of the step.
- **Who acts** (targets): users, groups, teams, `starter`, a user field of the form, or the manager of the starter. See [Who a step goes to](routing.md).
- **What they can answer** (outcomes): the buttons the holder sees, such as approve, reject and send back, each with where it leads: the next step, a named step or the end, and whether it needs a comment.
- **Who must decide**: the first one who picks the step up, everyone, or a number of them. A step that several people decide changes no field.
- **Skip**: a condition that skips the step, such as "Skipped when Estimated total ≤ 400".
- **Time and takeover**: how often a reminder goes out, the deadline, who is added when it passes, and when a colleague may [take over](acting.md#hand-on-or-take-over).
- **Permission to answer**: who may choose which outcome. A step that goes to somebody does not yet give that person the permission to approve. **Publish** offers it for the people, teams and groups that you named. For **The starter’s manager** or a person in a field, give it here to a group or a team that holds them, such as Managers.

For each field you say whether the step shows it and whether it can be changed there.

The **Form** tab says for how many hours an action can be undone, after which step nothing can be undone, and whether people can start the form without signing in. The builder and the form both say so when they can.

## Sections, fields and conditions

A step's form is a list of fields, optionally grouped in sections. The seventeen controls and the rules that show, hide, collapse, require, lock or skip a field or a section are described in [Fields and conditions](forms.md).

## Editing together

More than one person can edit a draft at the same time, and nobody waits. The bar shows who else is here; choose a person to go to where they are and follow them, until you change something or choose them again. The field or the step a person is in carries their name and colour, and on a wide screen you see their pointer. What another person saves appears at once, without moving your cursor or touching what you are typing, and is marked for a moment with their name.

The activity page and the log get one change for each stretch of work, not one for each save: when a person pauses for a minute, when somebody else changes the form, and before a dry run or a publication ([ADR 0022](adr/0022-draft-saves.md)).

The server merges edits to different places. When two people change the same place differently, the second one sees both values there, with a choice between them; everything else goes on saving meanwhile. Without a connection your edits stay on the device, also when the page closes, and are merged in when the connection is back.

## Sharing

**Permissions**, below the form, lists who may do what, in the words of the presets. The scopes that the engine stores show when you point at a line. It adds a grant for a user, a group or a team, on the flow or on one step, either as explicit scopes or through a preset:

| Preset | Scopes |
|---|---|
| Starter | `instance.start` on the flow |
| Approver | `step.outcome:approve`, `step.outcome:reject` on a step |
| Reviewer | `step.outcome:send_back` on a step |
| Viewer | `instance.read`, `instance.timeline` on the flow |
| Editor | `flow.edit`, `flow.dryrun`, `instance.read`, `instance.timeline`, `task.reassign` on the flow |
| Builder | Editor plus `flow.build` |

A preset expands to scopes when the grant is made; the engine and the API know only scopes. **Ask** answers a question such as "Who can approve at Finance?". Each change stands in Activity with its author and time.

## Dry run

The dry-run panel runs the draft or any published version against sample data, without side effects:

- the **route**: each step as active or skipped, with the condition that skipped it;
- the **assignees** of each active step and the target they resolve through;
- the **preview inbox**: the emails the next step would send;
- the **connector calls**: the reads it made, and each write as "Would have sent" ([Connectors](connectors.md#in-a-dry-run));
- the **timers**: a simulated clock moves forward by minutes or days, and the reminders and the escalation that fire show in the inbox.

The answers that a form must have start as examples, so a run needs no typing.

Running as another person needs the `org.impersonate` scope, and the log records each use. Nothing else of a dry run is stored, and a dry run never shows in live views.

## Versions and differences

The builder shows the published versions with their content hashes and, for each, the field-level difference from its parent with the author of each change. The difference between a version and the draft shows what a publication would change.

## Publish

**Publish** first says what changes for the people who fill in the form and who changed it, asks who can start it when nobody can yet, and offers the permissions that the people named in the steps still need. It then freezes the draft as the next version. Submissions in progress stay on the version they started on. An open draft submission on the old version moves to the new one when its author opens it again: it keeps every value that fits, highlights a new required field, and shows a value that no longer fits without deleting it.

## The same flow as a file

Everything the builder does to a draft, the CLI does from a file: `coforms flow pull`, `push`, `diff`, `dry-run` and `publish`. See [A flow as a file](flow-files.md).
