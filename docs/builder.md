# The builder

<!-- description: Design a flow in the browser with CoForms's multiplayer builder: steps, sections, fields and conditions, sharing with presets, a dry run with a simulated clock, the version difference, and publishing. -->

The builder is where a flow is designed in the browser. It edits the draft of one flow through the same public API that the CLI uses, and the engine decides what is valid, who may change what, and what a publication records. Open it from the flows list, or at `/?flow=<slug>&builder=1`.

## Create a flow

Choose **New flow** on the flows list (`/?new=1`), name it, and pick what to start from: blank, a request with one approval, a request with a review and an approval, or a report. The address follows the title until you write your own. The new flow has a draft that runs from the first step to the last; name who acts in the later steps. Its creator holds `flow.build` on it.

## The canvas

The steps stand in a row, each as a sheet in its own colour with who acts, the buttons, when it is skipped and who must decide. Choose a sheet to see its form below, as the person who fills it in sees it. Edit the words of a field where they stand, add a field from the palette of sixteen, and move a field or a step by its handle, with the arrow keys on the handle, or with the buttons. The settings of the field, the step or the form stand beside the canvas; on a phone they open as a sheet.

Edits save by themselves after a short pause. The line under the title always says what is true: Saving, Saved, Offline or Conflict. **Undo** (Ctrl or Cmd and Z) and **Redo** take back your own edits and leave what others did since. Nothing reaches the people who fill in the form until you publish.

## Steps

Each step has a key, its targets, its outcomes and its form. Add a step, move it, or remove it. Structural changes need the `flow.build` scope; a person with `flow.edit` only can change labels, help text, option lists and email copy, and the structural controls are disabled for them.

For each step the settings panel sets:

- **Name**: one or two words; it is the step's key.
- **Who acts** (targets): users, groups, teams, `starter`, a user field of the form, or the manager of the starter. See [Routing](routing.md).
- **Buttons** (outcomes): the choices the holder sees, such as approve, reject, send back, and where each one leads: the next step, another step, or an end such as `rejected`.
- **Who must decide**: the first one who picks the step up, everyone, or a number of them. A step that several people decide changes no field.
- **Skip when**: a condition that skips the step. The condition builder writes it in plain language: "Skip this step when Overload credits ≤ 2".
- **Reminder** interval and **deadline** with the targets the escalation adds. See [Routing](routing.md).
- **Takeover**: always, after an idle period, or never.
- **Visible** and **editable** fields of the step.

The flow itself has settings for the undo window in hours, the final step, and whether anonymous access is allowed. Anonymous access shows a visible label in the builder and on the form.

## Sections, fields and conditions

A step's form is a list of fields, optionally grouped in sections. The sixteen controls and the rules that show, hide, collapse, require, lock or skip a field or a section are described in [Forms and conditions](forms.md).

## Editing together

More than one person can edit a draft at the same time, and nobody waits. The bar shows who else is here; choose a person to go to where they are. The field or the step a person is in carries their name and colour, and on a wide screen you see their pointer. What another person saves appears at once, without moving your cursor or touching what you are typing, and is marked for a moment with their name.

The server merges edits to different places. When two people change the same place differently, the second one sees both values there, with a choice between them; everything else goes on saving meanwhile. Without a connection your edits stay on the device, also when the page closes, and are merged in when the connection is back.

## Sharing

The sharing panel lists the grants of the flow as scopes, with the principal and the resource. It adds a grant for a user, a group or a team, on the flow or on one step, either as explicit scopes or through a preset:

| Preset | Scopes |
|---|---|
| Starter | `instance.start` on the flow |
| Approver | `step.outcome:approve`, `step.outcome:reject` on a step |
| Reviewer | `step.outcome:send_back` on a step |
| Viewer | `instance.read`, `instance.timeline` on the flow |
| Editor | `flow.edit`, `flow.dryrun`, `instance.read`, `instance.timeline`, `task.reassign` on the flow |
| Builder | Editor plus `flow.build` |

A preset expands to scopes when the grant is made. The engine stores only scopes, and the API lists only scopes. Filtering the panel by a step answers "Who can approve at the registrar step?" without reading any code. Each grant change shows in the change feed with its author and time.

## Dry run

The dry-run panel runs the draft or any published version against sample data, without side effects:

- the **route**: each step as active or skipped, with the condition that skipped it;
- the **assignees** of each active step and the target they resolve through;
- the **preview inbox**: the emails the next step would send;
- the **timers**: a simulated clock moves forward by minutes or days, and the reminders and the escalation that fire show in the inbox.

Running as another person needs the `org.impersonate` scope, and the log records each use. Nothing else of a dry run is stored, and a dry run never shows in live views.

## Versions and differences

The builder shows the published versions with their content hashes and, for each, the field-level difference from its parent with the author of each change. The difference between a version and the draft shows what a publication would change.

## Publish

**Publish** first says what changes for the people who fill in the form and who changed it, and offers the permissions that the people named in the steps still need. It then freezes the draft as the next version. Submissions in progress stay on the version they started on. An open draft submission on the old version moves to the new one when its author opens it again: it keeps every value that fits, highlights a new required field, and shows a value that no longer fits without deleting it.

## The same flow as a file

Everything the builder does, the CLI does from a file: `coforms flow pull` writes the draft in its canonical form, `coforms flow push` turns the file's differences into operations, `coforms flow diff` shows the difference between versions, `coforms flow dry-run` runs the dry run, and `coforms flow publish` publishes. A developer and a coordinator edit the same draft; neither blocks the other. See the [CLI reference](cli.md).
