# Forms and conditions

<!-- description: The sixteen form controls of CoForms, sections, per-step visibility and editability, and the rules that show, hide, collapse, require, lock or skip fields from one JSON expression tree the visual condition builder writes. -->

Each step of a flow shows a form. The form is part of the flow definition, so it is versioned, diffable and the same whether it was built in the browser or in a file. The server runs every rule and every validation again at each submission; it never trusts the client's view of the form.

## Controls

| Control | Captures |
|---|---|
| `text` | One line of text. |
| `long-text` | Several lines of text. |
| `number` | A number. |
| `money` | An amount. |
| `date` | A date. |
| `select` | One option from a list. |
| `multi-select` | Several options from a list. |
| `checkbox` | A checked state. |
| `radio` | One option, each shown. |
| `yes-no` | Yes or no. |
| `email` | An email address. |
| `phone` | A phone number. |
| `file` | A file upload. |
| `user` | A person from the directory. A step can target the person chosen here (`field:<key>`). |
| `static` | Text the form shows and does not capture. |
| `repeating` | A section the author can repeat: a list of rows with the same fields. |

Each field has a key, a label, optional help text, and whether it is required. Choice controls have an option list. A person with `flow.edit` can change labels, help text and options; adding or removing a field needs `flow.build`.

## Sections

A section groups fields under a heading, and can be collapsed by default. A rule can show, hide, collapse, require, lock or skip a whole section.

## Visible and editable per step

Each step lists which fields it shows and which fields its holder may edit. A registrar step can show the student's request read-only and add its own fields. A field that a step does not show is not sent to that step's holder at all; the server enforces this, not the page.

## Rules

A rule is one condition with one effect on the fields and sections it targets:

```json
{ "when": { ">": [{ "var": "overload_credits" }, 2] }, "effect": "require", "targets": ["justification"] }
```

| Effect | Does |
|---|---|
| `show`, `hide` | Presentation only. A hidden field keeps its value. |
| `collapse` | Collapses a section. |
| `require` | Makes the targets required. |
| `lock` | Makes the targets read-only. |
| `skip` | Drops the targets from the step's capture: absent from the view, not required, not recorded. |

Rules apply in document order and a later rule wins per target. A condition reads the instance's values at the root, plus the reserved `context` root: `context.step` is the current step and `context.user` the acting principal, so a rule can depend on data, on the step and on the person.

A step's **skip when** condition uses the same expression format and skips the whole step. The timeline then records the step as skipped with the condition, for example "chair skipped: overload_credits ≤ 2".

## One expression format

Every condition is a JSON expression tree in the JSON Logic form. The visual condition builder writes it ("Skip this step when [Overload credits] [≤] [2]"), and a developer writes it in the file. The two are the same tree, so a condition written in the builder round-trips through `coforms flow pull` and back. The engine evaluates a path read (`var`), the comparisons (`==`, `===`, `!=`, `!==`, `<`, `<=`, `>`, `>=`), membership (`in`), the logic operators (`and`, `or`, `not` or `!`, `if`, `!!`) and arithmetic (`+`, `-`, `*`, `/`, `%`). An unknown operator or a path the data does not have is an error, never a silent false. The condition builder draws comparisons, all-of, any-of and not; a tree it cannot draw is shown as JSON and kept intact.

### A rule in TypeScript

When a condition does not fit in comparisons, write it in TypeScript. A `ts` node stands wherever a condition does, in `skipWhen` or in a rule's `when`, and as an operand of `and`, `or`, `not` and the others:

```json
{
  "when": {
    "and": [
      { "==": [{ "var": "context.step" }, "request"] },
      {
        "ts": "const rows = data.courses as { credits: number }[]\nreturn rows.reduce((sum, row) => sum + row.credits, 0) > 18",
        "label": "More than 18 credits"
      }
    ]
  },
  "effect": "require",
  "targets": ["justification"]
}
```

- `ts` is one expression, such as `data.credits > 2`, or a function body with a `return`.
- `data` holds the instance's values by field key. A field without a value is `undefined`.
- `context` holds `step` and `user` in a rule. It is `null` in a skip condition, which belongs to no person.
- The answer must be `true` or `false`. A number, a text or nothing is an error.
- `label` is what the builder, the dry run and the PDF show for the rule. Without one they show the first line of the source.
- Types are for your editor. Only types that can be erased are allowed: no `enum`, no `namespace`, and `value as T` instead of `<T>value`.

The push checks every rule. A syntax error is refused with the rule, the line and the column, for example `the skip condition of step chair: line 2, column 11: Expression expected`. `coforms flow validate <file>` says the same without a server. When a source holds types, the server stores the text without them beside it as `js`, and that text is what runs, so a published version gives the same answer on every host. You never write `js`: a push makes it from `ts` again.

A rule runs in a sandbox (ADR 0008, [Security](security.md#rules)). It has the plain language: objects, arrays, texts, `Math`, `JSON`, `RegExp`, `Map` and `Set`. It has no clock, no random numbers, no network and no modules. Each evaluation starts from the same empty state and has these limits:

| Limit | Value |
|---|---|
| Source | 16,384 characters |
| Rules | 40 TypeScript rules in one definition |
| Work | 20 million steps of the sandbox, about 600,000 turns of a simple loop |
| Memory | 4 MiB |
| Stack | 128 KiB |

The work is counted and not timed, so a rule that is over the limit is over it on every machine. A rule that throws, gives anything but `true` or `false`, or goes over a limit refuses the submission and names itself; the engine never guesses an answer. The interface does not run rules: the server evaluates them and the page shows the result.

## Validation

The server validates each submission against the published version the instance runs on: required fields, control types, option lists, and every rule. A refusal names the field and the reason, and the interface shows it on the field. The values a step captured are recorded with the step's completion and read back through the public API only.

## Printing

Each instance renders as a PDF for the current step (`/api/v1/instances/<id>/pdf`), with the same visibility rules as the page. The task page links to it.
