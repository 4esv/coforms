# A form as a file

<!-- description: Keep a CoForms form in a repository: pull it as canonical JSON or write it in TypeScript with checked field keys, push it to the draft, dry-run it in the terminal, publish it, and generate types for its values. -->

People see a form. The files and the commands call it a flow, and it is one document. The builder edits it in the browser, and the `coforms` command moves it between a file and the server. Both change the same draft.

## Pull, edit, push

```sh
coforms login --server http://localhost:8080 --as "Eric Halvorsen"
coforms flow pull travel-authorization
# edit travel-authorization.flow.json
coforms flow validate travel-authorization.flow.json
coforms flow push travel-authorization.flow.json
coforms flow diff travel-authorization --from 2 --to draft
coforms flow publish travel-authorization
```

`--as` works on a [demo server](demo.md). Elsewhere `coforms login --server <url>` opens the sign-in of your organization.

- The name of the file is the slug of the flow: `travel-authorization.flow.json`.
- A pull writes the **canonical form**: a fixed order of the keys, two spaces, one newline at the end. The same draft always gives the same bytes, so a diff in Git shows only real changes.
- A push makes the draft equal to the file. If somebody changed the draft in the browser since your last pull, pull first and merge in Git. Otherwise your file replaces their change. The log keeps both.
- The first push of a new slug creates the flow. That needs `flow.build` on the organization or on that slug.
- Nothing reaches the people who fill it in until you publish.

`push` accepts what `schemas/flow/v2.json` describes. Give the schema to your editor, and it completes the keys and marks a mistake. In VS Code, put this in `.vscode/settings.json`:

```json
{
  "json.schemas": [
    {
      "fileMatch": ["*.flow.json"],
      "url": "https://raw.githubusercontent.com/4esv/coforms/main/schemas/flow/v2.json"
    },
    {
      "fileMatch": ["*.cases.json"],
      "url": "https://raw.githubusercontent.com/4esv/coforms/main/schemas/cases/v1.json"
    }
  ]
}
```

A `$schema` key in the flow file itself would not last: it is no part of the flow, so the next pull writes the file without it.

## The subject of a request

`title` says what one request is about. It is text with field keys in braces:

```json
{ "schemaVersion": 2, "title": "Travel to {destination}", "steps": [] }
```

Lists, the inbox, search and notifications show it. A reader sees only the answers that they may read. Without a `title`, the title of the form and the first text answer make the subject.

## The words of a form

A step, an outcome, a section and a field have a key, which never changes, and a label, which is what people read. Without a label they read the key in words: `dept-chair` is "Dept chair".

```json
{
  "schemaVersion": 2,
  "description": "Buy equipment, supplies or a service.",
  "category": "Finance",
  "steps": [
    {
      "key": "finance_approval",
      "label": "Finance approval",
      "targets": [{ "team": "finance" }],
      "sections": [
        { "key": "budget", "label": "Budget", "fields": [{ "key": "code", "control": "text", "label": "Budget code", "help": "Ten digits, as on the ledger." }] }
      ],
      "outcomes": ["approve", "send_back"],
      "outcomeLabels": { "send_back": "Return for changes" }
    }
  ]
}
```

`description` and `category` stand in the list of forms. All of them are optional, and changing one needs only `flow.edit` ([ADR 0032](adr/0032-labels.md)).

## The answers in an email

`emailFields` names one to six fields whose answers an email may hold, in the order that it shows them:

```json
{ "schemaVersion": 2, "emailFields": ["total", "department"], "steps": [] }
```

A person who has to act gets them in the email when their steps show these fields. Without `emailFields`, an email holds the subject and no other answer. In the builder, **Include in emails** under Settings chooses them. An email stays in a mailbox, so name only what decides ([ADR 0034](adr/0034-what-an-email-holds.md)).

## Dry run

```text
$ coforms flow push time-off.flow.ts
pushed time-off.flow.ts (draft version 1, 4 changes)
$ coforms flow dry-run time-off --data week.json --as "Christopher Dunn"
time-off draft, as Christopher Dunn
  request  starter             Christopher Dunn
  manager  manager-of:starter  Rajesh Iyer
  office   team:facilities     Denise Holloway, Gary Petersen, Carlos Mendoza
email: assignment to Rajesh Iyer (manager)
```

`--data` is a JSON object with the values of the request form. `--advance P2D` moves the clock two days on and shows the reminders that go out. `--as` runs it as another person and needs `org.impersonate`.

## Write it in TypeScript

A file that ends in `.flow.ts` exports a flow. `validate`, `push`, `test` and `types` take it like a JSON file. `coforms flow init time-off --ts` writes one to start from.

```ts
import { defineFlow } from 'coforms'

export default defineFlow({
  fields: {
    from: { control: 'date', label: 'First day away', required: true },
    days: { control: 'number', label: 'Working days', required: true },
    note: { control: 'text', label: 'Anything they should know?' },
  },
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], fields: ['from', 'days', 'note'] },
    {
      key: 'manager',
      targets: [{ 'manager-of': 'starter' }],
      fields: ['from', 'days', 'note'],
      outcomes: ['approve', 'send_back'],
      skipWhen: { '<=': [{ var: 'days' }, 2] },
    },
    {
      key: 'office',
      targets: [{ team: 'facilities' }],
      fields: ['from', 'days'],
      outcomes: ['approve'],
    },
  ],
})
```

It is the same format with one difference: `fields` declares each field once, and a step lists the keys of the fields it shows. A step that only shows a field does not ask for it again, so `required` and `default` count where the field is in `editable`. On the request form every field is, unless you list them.

- A field key, a step key, an option or a target that the flow does not have is an error in the editor, and says which ones there are.
- A value that several flows share, such as a limit or a list of budget codes, is a constant that they import.
- A condition is a tree, `{ '<=': [{ var: 'days' }, 2] }`, or a [function](rules.md). The builder draws a tree as a sentence, and shows a function by its label.

`coforms flow json time-off.flow.ts` prints the canonical JSON that the push would send. The file on the server is that JSON: a pull gives JSON, never your TypeScript. So decide for each flow where its source is. If a coordinator changes it in the browser, carry the change into the TypeScript file, or go on with the JSON.

### Types in your editor

The command itself needs no setup: it knows `coforms` as an import in any folder. For the types in your editor, install the checkout of the repository as a development dependency. No package is published yet.

```sh
npm install --save-dev ../coforms
npx coforms flow test
npx tsc --noEmit
```

Node runs a TypeScript file without checking its types, so run `tsc` in your CI beside the tests. The project needs `"type": "module"`, and in `tsconfig.json` `"module": "nodenext"` and `"strict": true`.

A `.flow.ts` file is a program that runs with your rights. Read one from somebody else before you push it.

## Types for the values

A program that reads requests through the [API](api.md) can have their types:

```text
$ coforms flow types time-off --version draft
// time-off, the draft. Written by `coforms flow types`; run it again when the flow changes.

/** The values of a submitted request. A value that a later step or a rule decides on may be absent. */
export type TimeOffValues = {
  /** First day away */
  from: string
  /** Working days */
  days: number
  /** Anything they should know? */
  note?: string
}

/** The steps, in order. */
export type TimeOffStep = 'request' | 'manager' | 'office'

/** The outcomes of each step that has any. */
export type TimeOffOutcomes = {
  manager: 'approve' | 'send_back'
  office: 'approve'
}
```

Without `--version` they are the types of the newest published version. `--out time-off.types.ts` writes a file. A flow file in place of the slug needs no server.
