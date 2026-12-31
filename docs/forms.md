# Fields and conditions

<!-- description: The seventeen form controls of CoForms, signatures, sections, per-step visibility and editability, and the rules that show, hide, collapse, require, lock or skip fields from one JSON expression tree the visual condition builder writes. -->

Each step of a flow shows a form. The form is part of the flow definition, so it is versioned, diffable and the same whether it was built in the browser or in a file. The server runs every rule and every validation again each time somebody submits; it never trusts the client's view of the form.

## Controls

| Control | Captures |
|---|---|
| `text` | One line of text. |
| `long-text` | Several lines of text. |
| `number` | A number. |
| `money` | An amount, with the `currency` of the field as a code of ISO 4217, for example `USD` ([ADR 0033](adr/0033-currency.md)). |
| `date` | A date. |
| `select` | One option from a list. |
| `multi-select` | Several options from a list. |
| `checkbox` | A checked state. |
| `radio` | One option, each shown. |
| `yes-no` | Yes or no. |
| `email` | An email address. |
| `phone` | A phone number. |
| `file` | A file, with its content ([Files](#files)). |
| `user` | A person from the directory. A step can target the person chosen here (`field:<key>`). |
| `static` | Text the form shows and does not capture. |
| `repeating` | A section the author can repeat: a list of rows with the same fields. Its `currency` is that of the prices and values in the rows. |
| `signature` | A signature, typed or drawn, with who signed, when and what they signed ([Signatures](#signatures)). |

The columns of a `repeating` field stand in its label, after a colon. `"Items: name, asset tag and quantity"` is a table "Items" whose rows have the keys `name`, `asset_tag` and `quantity`. A column whose name ends in price, cost, amount, total, fee, value or salary holds money.

A number has no lowest or highest value, and a text has no pattern that you can set.

A value has a longest size: 2,000 characters on one line, 50,000 for `long-text`, and 200,000 for all the rows of a `repeating` section together. A longer one is refused when the person submits, with the field and the limit.

Each field has a key, a label, optional help text, and whether it is required. A required checkbox has to be ticked, a required list has at least one choice and a required table at least one row with something in it. For a question that a person may answer with no, use the yes/no control. Choice controls have an option list. A person with `flow.edit` can change labels, help text and options; adding or removing a field needs `flow.build`.

## Files

A `file` field takes one file: a PDF, an image, plain text or CSV, a Word, Excel, PowerPoint or OpenDocument file without macros, or a ZIP archive. Whoever may change the field uploads the file, and whoever reads the field opens it. A PDF or an image opens in the browser; the rest is a download.

The value of the field is `{ "id", "name", "size", "type", "sha256" }`. A signature covers it, so a file that was exchanged after somebody signed shows as changed. A file that was chosen and never sent is removed after a day. An older request may hold only the name of a file.

A holder of `org.redact` can remove the content for good, for example when somebody attached a passport. The name, the digest and the reason stay on the timeline. [ADR 0031](adr/0031-files.md) says how files are stored.

## Options from another system

The options and the default of a field can also come from another system, such as the budget codes of the finance system. See [Connections](connectors.md#fill-a-field).

## Signatures

A person signs a `signature` field by typing their name or drawing with a finger, a pen or a mouse. The `statement` of the field says what they sign; without one the label does.

```json
{ "key": "approval", "control": "signature", "label": "Signature", "statement": "I approve this purchase", "required": true }
```

The signature is made when the person sends the step. The server, not the page, records the signed-in person, its own time, the statement, the outcome they chose, and a SHA-256 hash over the form version and every value the person could see at that moment. A client sends only the mark, `{ "typed": "Ingrid Soto" }` or `{ "drawn": [[x, y, x, y, ...]] }` with whole numbers in a box of 600 by 200, and any other key is refused.

Each read checks the signature again. It is **valid**, or it says **changed after signing** and names the fields. After a return and a change, a required signature must be made again. So must one that another person made: a takeover or a reassignment never carries a signature over. Undoing the completion removes its signature. The signatures stand in the instance read under `signatures` and not under `values`, on the request page and in the PDF.

What to know when you build a form:

- A field that the signer saw empty and that a later step fills in counts as a change. Show such a field on the later step only.
- A draft holds no signature, and a step that needs several decisions takes none.
- A rule or a skip condition cannot read a signature. Set `required` to demand one.

A signature here is evidence with an audit trail: this account sent this mark over these values at this time. It is not a digital certificate, and CoForms makes no claim that it meets a law or a regulation such as 21 CFR Part 11, eIDAS or the ESIGN Act. On a demo server, where anyone acts as anyone, it proves nothing. [ADR 0020](adr/0020-signature-control.md) has the exact record and hash.

## Sections

A section groups fields under a heading, and can be collapsed by default. A rule can show, hide, collapse, require, lock or skip a whole section.

## Visible and editable per step

Each step lists which fields it shows and which fields its holder may edit. A finance step can show the request read-only and add a budget code. The server does not send a field that a step does not show to that step's holder at all.

## Rules

A rule is one condition with one effect on the fields and sections it targets. It stands in the `rules` of a step:

```json
{ "when": { ">": [{ "var": "total" }, 400] }, "effect": "require", "targets": ["quote"] }
```

| Effect | Does |
|---|---|
| `show`, `hide` | Presentation only. A hidden field keeps its value. `show` brings back what `visible` leaves out or an earlier rule hid, and takes nothing away. For "show it only when", write `hide` with the condition turned round: `{ "!": [ … ] }`. The builder does that for **Show when**. |
| `collapse` | Collapses a section. |
| `require` | Makes the targets required. |
| `lock` | Makes the targets read-only. |
| `skip` | Drops the targets from the step's capture: absent from the view, not required, not recorded. |

Rules apply in document order and a later rule wins per target. A condition reads the instance's values at the root, plus the reserved `context` root: `context.step` is the current step and `context.user` the acting principal, so a rule can depend on data, on the step and on the person.

A step's **skip when** condition uses the same expression format and skips the whole step. The timeline then records the step as skipped with the condition, for example "Not needed: Estimated total is at most 400.00".

## One expression format

Every condition is a JSON expression tree in the JSON Logic form. The builder writes it as a sentence ("Skipped when Estimated total ≤ 400"), and a developer writes it in the file. The two are the same tree, so a condition written in the builder round-trips through `coforms flow pull` and back. The engine evaluates a path read (`var`), the comparisons (`==`, `===`, `!=`, `!==`, `<`, `<=`, `>`, `>=`), membership (`in`), the logic operators (`and`, `or`, `not` or `!`, `if`, `!!`) and arithmetic (`+`, `-`, `*`, `/`, `%`). An unknown operator or a path the data does not have is an error, never a silent false. The condition builder draws comparisons, all-of, any-of and not; a tree it cannot draw is shown as JSON and kept intact.

When a condition does not fit in comparisons, write it as a [rule in TypeScript](rules.md).

## Validation

The server validates each submit against the published version the request runs on: required fields, control types, option lists, and every rule. A refusal names the field and the reason, and the page shows it on the field.

## Printing

**Print** on a request (`/api/v1/instances/<id>/pdf`) shows it as the current step does, with the same visibility rules as the page: the subject, the status and the facts, the answers in their sections, rows as a table with their total, the approvals with person, outcome and date, the signatures and the comments that everybody in the request can read. A signature stands with the person, the time, the statement, the start of the hash and the result of the check. Each page names the request, and the foot says who printed it and when, in the time zone of the organization. A name prints in Latin, Greek, Cyrillic, Arabic, Hebrew, Devanagari, Thai, Chinese, Japanese and Korean script.
