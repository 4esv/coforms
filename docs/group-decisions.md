# Group decisions

Some steps need more than one approval: a committee, two signatures, every head of department.

(Picture: A contract on the phone of a committee member: the steps before are approved, one of four members has approved, and the buttons are Return for changes and Approve.)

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

`approve` counts toward the number, or the first outcome in the list when the step has no `approve`. Any other outcome closes the step at once: a return goes to the step it names, and the rest lead [where the step says](https://coforms.aesv.io/docs/routing.md#where-an-outcome-leads), which is the next step by default.

## Who is asked

The people are fixed when the request enters the step. Somebody who joins the team later is not asked, and somebody who leaves the organization is no longer waited for.

A flow owner can add a person with a reassign, or replace one who has not decided. An escalation adds its targets to the people who decide. If too few people are found to reach the number, the task has [no assignee](https://coforms.aesv.io/docs/routing.md#no-assignee).

## Test it

A [test case](https://coforms.aesv.io/docs/test-a-flow.md) decides as each person in turn. This one says that two of three are enough:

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
