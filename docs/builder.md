# Build a form

<!-- description: Build a CoForms form in the browser: fields and conditions, a workflow with assignees, outcomes, due times and reminders, who has access, a test with a simulated clock, versions, and publishing. -->

The builder is where a form is made in the browser. It edits the draft of one form, and nothing reaches the people who fill it in until you publish. Open **Forms**, then a form. The API, the CLI and the files call a form a flow.

## Make a new form

Press **New form** on the Forms page. Give it a title, and choose what to start from: a blank form, a request with one approval, a multi-level approval by amount, a committee decision, an intake with triage, or a file that was exported. The address of the form follows the title and cannot change later. You hold the right to change a form that you make.

The builder has five tabs. Everyone who works on the form sees the same draft.

## Fields

<picture>
  <source srcset="assets/fields-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/fields-light.webp" alt="The Fields tab of the builder: the steps and the fields on the left, the form of the chosen step in the middle, and the settings of the step on the right." width="1440" height="900">
</picture>

The steps and their fields stand on the left, the form of the chosen step in the middle, as people see it, and the settings of what you select on the right. Add one of the seventeen kinds of field from the list, or press `a`. Move a field by dragging it, or with Alt and the arrow keys. A field has a label, a line of help, and settings for its kind, such as options, a currency or a default value. A new field also shows, to read, in each later step that shows every answer so far. **Steps** in its settings says where it shows and who can change it.

**Conditions** show, hide, require or lock a field or a section. You read and write them as a sentence, for example "Shown when Travel region is International". A condition compares the answer to another field that was asked by then, or asks whether it is answered. [Fields and conditions](forms.md) has every control and rule.

## Workflow

<picture>
  <source srcset="assets/workflow-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/workflow-light.webp" alt="The Workflow tab: a diagram with a box for each step, who decides there, when it is due, and lines to where each outcome leads." width="1440" height="900">
</picture>

The diagram shows each step with who acts, when it is due and where each outcome leads. **Table** shows the same as rows. For each step you set:

- **Assignees**: people, groups, teams, the requester, the manager of the requester, or the person named in a field. See [Who a step goes to](routing.md).
- **Decision rule**: one person decides, everyone does, or [a number of them](group-decisions.md).
- **Parts**: several offices decide [at the same time](group-decisions.md#several-offices-at-the-same-time), each with its own people, condition and fields. The diagram draws them side by side.
- **Outcomes**: the buttons, such as approve, reject and return for changes. Each one leads to the next step, a named step or the end, and can require a comment.
- **Skipped when**: a condition that skips the step.
- **Reminders and due time**: how long the step may take, how often it reminds, and who is also assigned when it is late.
- **Take over**: when another assignee may [take over](acting.md#hand-on-or-take-over) a claimed step.
- **When completed**: what the step sends to [another system](connectors.md).

A step can go to somebody who may not decide there yet. The builder says so and offers to give the permission.

## Permissions

**People** has a row for each person, group and team, and a column for each thing they may do: decide at a step, submit, see all requests, reassign, cancel, edit text, edit all, and give access. **Add access** starts from a role:

| Role | May |
|---|---|
| Requester | submit requests and follow their own |
| Approver | decide at the steps that you choose, when they are assigned |
| Viewer | see every request and its history |
| Editor | that, and change text and options, and publish them |
| Owner | that, and change every part, reassign, cancel and give access |

**Fields by step** says which fields each step shows and which ones can be changed there. **Check access** answers what one person may do, and through which role, group or team. Access counts at once, also on the published form. The engine stores [scopes](concepts.md#scopes-say-who-may-do-what) and knows no roles.

## Settings

The title, the description and the category say what the form is for. **Subject** says what one request is called in lists, search and emails, for example "Travel to {Destination city}". You can choose the answers that emails include, for how many hours a withdrawal or a cancellation can be undone, and the step after which nothing can be undone.

Edits save by themselves after a short pause, and the header says whether everything is saved. **Undo** (Ctrl or Cmd and Z) and **Redo** take back your own edits and leave what others did since.

## Editing together

More than one person can edit a draft at the same time, and nobody waits. The header shows who else is here; choose a person to go to where they are. The field or the step a person is in carries their picture, the header names the control ("Priya Shah is at City, Help text"), and on a wide screen you see their pointer. What another person saves appears at once, without moving your cursor or touching what you are typing, and is marked for some seconds with their name and what they changed. What they removed is named, and so is a condition or an outcome that no longer fits after two edits.

The audit log gets one change for each stretch of work, not one for each save: when a person pauses for a minute, when somebody else changes the form, and before a test or a publication ([ADR 0022](adr/0022-draft-saves.md)).

The server merges edits to different places. When two people change the same place differently, the second one sees both values there, with a choice between them; everything else goes on saving meanwhile. Without a connection your edits stay on the device, also when the page closes, and are merged in when the connection is back.

## Preview and test

**Preview and test** shows the form on a desktop and on a phone, and runs the draft or any published version against sample answers. **Fill with examples** saves the typing. The result says:

- the **route**: each step, who gets it and why, or the condition that skipped it, and where each decision leads;
- the **emails** that would go out;
- the **connection calls**: the reads it made, and each write as "Would have sent" ([Connections](connectors.md#in-a-dry-run));
- the **time**: move the clock on and see the reminders and the escalation.

It is the same as `coforms flow dry-run`: it runs the code that a real request runs, stores no request and sends nothing. Running it as another person needs the scope `org.impersonate`, and the log records each use.

## Versions

**Versions** lists what was published, by whom and when, and how many requests run on each version. Select two to compare them, field by field, or one with the draft.

## Publish

**Publish** first says what changes for the people who fill in the form and who changed it, and what is still missing, such as a step whose assignees cannot decide yet. It then freezes the draft as the next version. Requests in progress stay on the version they started on. A draft request on the old version moves to the new one when its author opens it again: it keeps every value that fits, highlights a new required field, and shows a value that no longer fits without deleting it.

## The same form as a file

Everything the builder does to a draft, the CLI does from a file: `coforms flow pull`, `push`, `diff`, `dry-run` and `publish`. See [A form as a file](flow-files.md).
