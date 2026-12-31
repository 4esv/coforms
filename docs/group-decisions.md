# Group decisions

<!-- description: Let several people decide on one step of a CoForms flow: everyone, a number of them, or several offices side by side. Who is asked, what closes the step, how to undo a decision, and what happens when somebody leaves. -->

Some steps need more than one approval: a committee, two signatures, every head of department.

<picture>
  <source srcset="assets/committee-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/committee-light.webp" alt="A contract on the phone of a committee member: the steps before are approved, one of four members has approved, and the buttons are Return for changes and Approve." width="390" height="780">
</picture>

## Decide

The request is in the inbox of each person until that person decides. There is no **Claim**, because nobody holds the step. The approvals show who decided, what they chose and what they said, and who is still to decide.

While the step is open you can undo your own decision and decide again. The decisions of the others stay.

## Set it up

In the builder, open **Workflow**, select the step and set its **Decision rule**. In a file, set `completion`:

| Value | The step completes when |
|---|---|
| absent or `"first"` | the person who claims the task completes it |
| `"all"` | every assignee approves |
| `{ "count": 2 }` | two assignees approve |

These steps capture no values, so they list no `editable` fields. The request form cannot be one.

## What closes the step

`approve` counts toward the number, or the first outcome in the list when the step has no `approve`. Any other outcome closes the step at once: a return goes to the step it names, and the rest lead [where the step says](routing.md#where-an-outcome-leads), which is the next step by default.

## Who is asked

The people are fixed when the request enters the step. Somebody who joins the team later is not asked, and somebody who leaves the organization is no longer waited for, also when they left while the request was withdrawn or already at a later step and an undo brought it back.

A person who is away can have a [stand-in](away.md), whose decision then counts as that of the person. Each person takes part once, so somebody who decides here already cannot decide for another one too. In a step with parts that is once in each part.

A flow owner can add a person with a reassign, or replace one who has not decided. An escalation adds its targets to the people who decide. If too few people are found to reach the number, the task has [no assignee](routing.md#no-assignee).

## Several offices at the same time

Legal, finance and IT read the same contract, and none of them needs the answer of another. Give the step **parts**: each part is one office, and all of them have the request at once. The steps of the request show a line for each part, with who approved and who it waits for.

In the builder, open **Workflow**, select the step and choose **Several parts side by side** under **Who decides**. In a file, set `parts` in place of `targets` ([the whole file](../examples/supplier-contract.flow.ts)):

```json
{
  "key": "reviews",
  "label": "Reviews",
  "fields": [
    { "key": "supplier", "control": "text", "label": "Supplier" },
    { "key": "yearly", "control": "money", "label": "Cost per year" },
    { "key": "draft", "control": "text", "label": "Link to the draft" }
  ],
  "outcomes": ["approve", "reject", "send_back"],
  "transitions": { "reject": { "end": "rejected", "comment": "required" } },
  "parts": [
    { "key": "legal", "label": "Legal", "targets": [{ "team": "legal" }] },
    {
      "key": "finance",
      "label": "Finance",
      "targets": [{ "team": "finance" }],
      "completion": { "count": 2 },
      "skipWhen": { "<=": [{ "var": "yearly" }, 5000] },
      "fields": ["supplier", "yearly"]
    }
  ]
}
```

| A part has | Meaning |
|---|---|
| `key`, `label` | Its name. People read the label. |
| `targets` | Who decides for it, as on a [step](routing.md#target-types). |
| `completion` | How many of them must approve. Without it, one is enough. Nobody claims a part. |
| `skipWhen` | The part does not apply when this holds. The request then does not wait for it, and its page says why. |
| `fields` | What its people see. Without it, all that the step shows. |
| `reminderMinutes`, `deadlineMinutes`, `escalationTargets` | Its own times. Without them, those of the step. |

- The request goes on when each part that applies has approved, in any order. If no part applies, the step is skipped.
- A rejection or a return by one part counts at once for the whole step, and the others lose the task. The history keeps what they had decided.
- The buttons and where they lead belong to the step, and so does the permission to use them.
- Somebody who belongs to two parts decides for each one. The page asks for which part the decision is.
- An [agent](agents.md#decide-with-a-prepared-decision) prepares a decision for one part, and only the people of that part read it.
- If one part has nobody, the owners of the form get an email that names it. The other parts can decide meanwhile.
- [Reports](board.md) show the time of each part, so you see which office takes longest.

A part cannot ask for answers. An office that has to fill in a field needs a step of its own. A condition on a later step cannot ask what a part decided. See [ADR 0037](adr/0037-parts-of-a-step.md).

## Test it

A [test case](test-a-flow.md) decides as each person in turn. This one says that two of three are enough:

```json
{
  "name": "two of the committee are enough",
  "actions": [
    { "by": "lea", "outcome": "approve" },
    { "by": "ines", "outcome": "approve" },
    { "by": "kai", "outcome": "approve" }
  ],
  "expect": { "done": true }
}
```

For a step with parts, a case can say which parts apply and which ones the request still waits for. An action names a `part` when the person belongs to more than one:

```json
{
  "name": "one of finance is not enough",
  "data": { "yearly": 24000 },
  "actions": [
    { "by": "lea", "outcome": "approve" },
    { "by": "fay", "outcome": "approve", "part": "finance" }
  ],
  "expect": {
    "parts": { "reviews": ["legal", "finance"] },
    "at": "reviews",
    "waits": ["finance"]
  }
}
```
