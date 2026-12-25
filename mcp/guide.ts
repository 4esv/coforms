// AG-6, DF-1, FM-1, FM-2, WF-1, WF-2, AS-1, DX-6: the format of a form, for a
// reader who has to write one from this page alone. Short, complete and held
// against the engine by mcp/guide.test.ts: every control, every effect,
// every target and every operator that the engine knows stands here, and each
// JSON block is checked.

import { EXAMPLE, EXAMPLE_CASES } from './example.js'
import { ACCEPTS } from './forms.js'
import { answerShape, list, shape } from './schema.js'
import { READS, type Tool } from './tool.js'
import { line } from './words.js'

/** JSON with what fits on one line on one line: half the length, and easier to follow. */
function print(value: unknown, indent = ''): string {
  if (typeof value !== 'object' || value === null) return JSON.stringify(value)
  const [open, close] = Array.isArray(value) ? '[]' : '{}'
  const parts = (inner: string): readonly string[] =>
    Array.isArray(value)
      ? value.map((item) => print(item, inner))
      : Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${print(item, inner)}`)
  const flat = parts('').join(', ')
  if (!flat.includes('\n') && indent.length + flat.length < 96) {
    return Array.isArray(value) ? `[${flat}]` : `{ ${flat} }`
  }
  const inner = `${indent}  `
  return `${open}\n${parts(inner)
    .map((part) => `${inner}${part}`)
    .join(',\n')}\n${indent}${close}`
}

const json = (value: unknown): string => `\`\`\`json\n${print(value)}\n\`\`\``

const controls = Object.entries({ ...ACCEPTS, static: 'nothing; it shows its label as text' })
  .map(([control, accepts]) => `| \`${control}\` | ${accepts.replaceAll('|', '\\|')} |`)
  .join('\n')

export const GUIDE = `# How to write a CoForms form

A form is one JSON document. It has steps. The first step is the form that a person fills in and sends. Each later step goes to people who look at the answers, may add some, and choose an outcome.

Work in this order: write the definition and its test cases, call \`check_form\` until there is no problem, no warning that you cannot explain, and every case holds. Then \`save_form_draft\`, then \`try_form\` with real answers, because only the server knows the real teams and managers. Tell the person in words what each step does and give them the link: a person publishes, you cannot.

## The document

| Key | Holds |
|---|---|
| \`schemaVersion\` | \`2\`. Required. |
| \`steps\` | The steps in order, at least one. Required. |
| \`title\` | What one request is about, with field keys in braces: \`"Loan of {item}"\`. Not the name of the form, which is the argument \`title\` of \`save_form_draft\`. |
| \`description\`, \`category\` | What the form is for, and the group that it stands in. |
| \`emailFields\` | One to six field keys whose answers an email may hold. Leave it out unless the person asks: emails leave the system. |
| \`undoHours\` | How long an action can be undone. 24 without it. |
| \`finalStep\` | The key of the step after which nothing can be undone. |

## A step

| Key | Holds |
|---|---|
| \`key\` | Its name in the file: lower-case letters, digits, \`_\` or \`-\`. Never change the key of a published step. Required. |
| \`targets\` | Who gets it. Required. The first step has \`[{ "starter": "starter" }]\`. |
| \`label\` | What people read, for example "Manager approval". |
| \`fields\` or \`sections\` | The fields that it shows: a list of fields, or a list of \`{ "key", "label", "fields" }\`. One of the two. |
| \`editable\` | The keys of the fields that the people of this step fill in. A later step without it only shows its fields. On the first step every field is editable. |
| \`outcomes\` | The buttons: \`approve\`, \`reject\`, \`send_back\` or words of your own. The first step has none. |
| \`outcomeLabels\` | What a button says, by outcome. |
| \`transitions\` | Where an outcome leads, by outcome. See below. |
| \`skipWhen\` | A condition. When it is true, the step is left out. |
| \`rules\` | What shows or is required under a condition. See below. |
| \`completion\` | \`"first"\`: the first person who takes the task decides (the default). \`"all"\`: everybody must approve. \`{ "count": 2 }\`: two of them must. The last two allow no \`editable\` fields. |
| \`parts\` | Several groups that decide at the same time, in place of \`targets\`. See below. |
| \`reminderMinutes\`, \`deadlineMinutes\` | How often to remind, and when it is due. 1440 is a day. |
| \`escalationTargets\` | Who else gets the task at the deadline. |
| \`takeover\`, \`idleMinutes\` | Whether a colleague may take over a task: \`"always"\`, \`"after-idle"\` (after \`idleMinutes\`) or \`"never"\`. |
| \`commentReaders\` | \`"deciders"\` keeps the comment of a decision from the person who asked. |
| \`visible\` | The keys of the fields to show, when not all. |
| \`calls\` | Calls of connections that an administrator made. Leave it out unless the person names one. |

## Targets

Each target has exactly one key:

| Target | Who |
|---|---|
| \`{ "manager-of": "starter" }\` | The manager of the person who asks. |
| \`{ "team": "finance" }\` | A team of CoForms, by its name. Take a likely name, and \`check_form\` lists the ones that exist when yours is none of them. |
| \`{ "group": "..." }\` | A group of the directory, by its id. |
| \`{ "field": "lead" }\` | The person chosen in the field \`lead\`, which has the control \`user\`. |
| \`{ "user": "..." }\` | One person, by their id, which no tool looks up. Use a team: people leave. |
| \`{ "starter": "starter" }\` | The person who asks. |

A target that finds nobody leaves the request stuck. Nothing stops people who ask from deciding on their own request when a target finds them. \`try_form\` shows both.

## Parts

Use \`parts\` when several departments read the same request and none waits for the other. One step for each department, in a row, takes longer.

${json({
  parts: [
    { key: 'legal', label: 'Legal', targets: [{ team: 'legal' }] },
    {
      key: 'finance',
      label: 'Finance',
      targets: [{ team: 'finance' }],
      skipWhen: { '<=': [{ var: 'value' }, 500] },
      fields: ['value', 'item'],
    },
  ],
})}

A step has two parts or more. It goes on when each part has approved, and any other outcome in one part ends the step for all. Each part has \`key\` and \`targets\`, and may have \`label\`, \`completion\`, \`skipWhen\`, \`fields\` (what its people see; the rest is hidden from them), \`reminderMinutes\`, \`deadlineMinutes\` and \`escalationTargets\`. A step with parts has no \`targets\`, \`completion\`, \`takeover\` or \`editable\` of its own, and the first step has no parts. Leave one part without \`skipWhen\` when somebody must always decide.

## A field

\`key\` and \`control\` are required. \`label\` is what people read, \`help\` one line under it, \`required\` true or false, \`default\` a first value. \`options\` lists the choices of \`select\`, \`multi-select\` and \`radio\`. \`currency\` (\`"USD"\`) goes with \`money\` and \`repeating\`. \`statement\` says what a person signs in a \`signature\`. \`optionsFrom\` and \`valueFrom\` read from a connection; leave them out unless the person names one.

A \`required\` field needs an answer: a \`checkbox\` has to be ticked (ask a question with \`yes-no\`), a \`multi-select\` needs a choice and a \`repeating\` a row with something in it. A number has no lower or upper limit.

A \`repeating\` field has no setting for its columns: its label lists them after a colon. \`"Items: name, asset tag and quantity"\` is a table "Items" with the keys \`name\`, \`asset_tag\` and \`quantity\`. A column whose name ends in price, cost, amount, total, fee or value holds money.

A step that shows an answer of an earlier step names the field again with the same \`key\` and \`control\`.

| Control | Takes |
|---|---|
${controls}

When you turn a paper form into a definition: give a choice for each row of boxes, a \`date\` for each date, \`money\` for each amount and \`user\` for each named colleague. Leave out what CoForms knows by itself: the name of the person who asks, the date of the request, the signature lines of approvers (each one is a step) and "office use only" boxes that a later step fills in (give them to that step in \`editable\`).

## Conditions

A condition is a tree. Each node has one operator:

${json({ and: [{ '>': [{ var: 'value' }, 500] }, { '==': [{ var: 'place' }, 'Off campus'] }] })}

\`var\` reads an answer by its key. The operators are \`==\` \`===\` \`!=\` \`!==\` \`<\` \`<=\` \`>\` \`>=\`, \`in\` (a value in a list), \`and\` \`or\` \`not\` \`!\` \`!!\` \`if\`, \`+\` \`-\` \`*\` \`/\` \`%\` and \`cat\`. In a rule, \`{ "var": "context.user" }\` is the person who looks.

A condition that reads an empty answer refuses the request. So make every field that a condition reads \`required\` on an earlier step, or give it a \`default\`. A \`yes-no\` holds \`"yes"\` or \`"no"\`, a \`checkbox\` holds true or false.

## Rules

A rule is \`{ "when": condition, "effect": effect, "targets": [field keys, or "section:<key>"] }\`. The effects are \`show\`, \`hide\`, \`require\`, \`lock\` (read only), \`collapse\` (a section) and \`skip\` (hide and drop the answer). Rules apply in order, and the last one wins. A hidden field is never required.

## Transitions

An outcome goes to the next step unless \`transitions\` says something else. **\`reject\` goes on too.** To end a request there:

${json({ transitions: { reject: { end: 'rejected', comment: 'required' } } })}

Each entry has exactly one of \`{ "end": "word" }\`, \`{ "to": "step key" }\` and \`{ "next": true }\`, and may have \`"comment": "required"\`. \`send_back\` has no entry, because the person chooses the step to return to.

## Test cases

A case gives the answers of one request and what must follow. The people exist only in the file. \`people\` gives each a \`manager\`, and \`teams\` and \`groups\` their members. \`data\` is a complete request, and each case changes only what it is about; \`null\` takes an answer away. In a case a signature is \`{ "typed": "Ana Reyes" }\`, a file is its name and a person is a name from \`people\`. \`actions\` say who does what after the request was sent: \`by\`, \`outcome\`, and \`data\`, \`comment\` and \`to\` where they are needed. \`after\` waits, for example \`"P2D"\`.

\`expect\` holds what you name: \`route\` (every step, when all approve), \`skipped\`, \`who\` (by step), \`outcomes\` (by step), \`fields\` (by step and field: \`shown\`, \`hidden\`, \`required\`, \`optional\`, \`locked\`, \`skipped\`, \`collapsed\`), \`emails\` (\`to\`, \`step\`, \`kind\`), \`at\` (the open step after the actions), \`done\`, and \`refused\`.

\`refused\` says why the submit or the last action must be refused. \`{ "serial": "is required" }\` holds when exactly these fields are at fault, with these messages, and \`"serial"\` when the reason has this word in it. \`true\` holds for any reason, also a wrong one, so name the field. \`refusedBecause\` in the answer of \`check_form\` gives the reason.

Write one case for each way through: each side of each condition, a refusal, and each field that a later step has to fill in. CoForms does not store the cases: give them to \`save_form_draft\` too, and to the person as a file.

## A whole form

${json(EXAMPLE)}

Its cases:

${json(EXAMPLE_CASES)}
`

/** The guide as a tool, because many clients offer a model no resources; with the teams of this installation. */
export const formGuide: Tool = {
  name: 'form_guide',
  title: 'How to write a form',
  description:
    'The whole format of a form and of its test cases, with one example, and the teams that a step here can go to. Read it once before you write or change a definition.',
  needs: 'read',
  annotations: READS,
  inputSchema: shape({}),
  outputSchema: answerShape({ teams: list('The teams of this installation.', { type: 'string' }) }),
  run: async (_, api) => {
    const teams = (await api.get<readonly { readonly name: string }[]>('/api/v1/teams')).map(
      ({ name }) => line(name)
    )
    const here =
      teams.length === 0
        ? 'No team exists here yet. An administrator makes them, so ask the person who should get each step.'
        : `Name a team in a target exactly as it stands here: ${teams.map((name) => `\`${name}\``).join(', ')}. When none of them fits, ask the person.`
    return { say: `${GUIDE.trimEnd()}\n\n## The teams here\n\n${here}`, data: { teams } }
  },
}
