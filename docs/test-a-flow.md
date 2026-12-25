# Test a form

<!-- description: Write test cases for a CoForms form and run them without a server: the route, the people, the buttons, the fields, the emails and the refusals that must follow from the data of one request. -->

A form decides who sees a request and who can stop it. A small change to a condition can skip an approval, and nobody notices until a request went past the wrong person. A test case holds such a rule in place.

## A first case

Put `time-off.cases.json` beside `time-off.flow.ts` or `time-off.flow.json`:

```json
{
  "people": { "ana": { "manager": "ben" } },
  "teams": { "facilities": ["kofi"] },
  "starter": "ana",
  "data": { "from": "2027-03-01", "days": 2 },
  "cases": [
    {
      "name": "two days need no approval",
      "expect": { "route": ["request", "office"], "emails": [{ "to": "kofi" }] }
    },
    {
      "name": "a week goes to the manager first",
      "data": { "days": 5 },
      "actions": [{ "by": "ben", "outcome": "approve" }],
      "expect": { "route": ["request", "manager", "office"], "at": "office" }
    }
  ]
}
```

```text
$ coforms flow test
time-off.flow.ts
  ok    two days need no approval
  ok    a week goes to the manager first

2 cases hold
```

If somebody changes the limit from 2 days to 5, the case says what differs, and which condition did it with which value:

```text
$ coforms flow test
time-off.flow.ts
  ok    two days need no approval
  FAIL  a week goes to the manager first
        action 1, ben: approve
          expected  accepted
          got       refused: step office: ben is not an assignee
        route
          expected  request, manager, office
          got       request, office
                    manager is skipped when days <= 5; days is 5

1 of 2 cases failed
```

## What a case does

The engine runs each case in memory. First it does a dry run, which gives the whole route. Then it submits the data as the requester and takes the actions in order, with the code that a live server runs. So a case is refused where the server would refuse it: a missing field, a wrong control type, a person who is not an assignee, an outcome the step does not have.

It uses no server, no database and no network. The clock starts at zero and moves only by `after`, so a case gives the same answer on every machine.

A case does not check grants, because they are not in the flow file. A person who may not approve on your server can approve in a case.

## The file

| Key | Holds |
|---|---|
| `people` | The people by id, each with a `manager` if they have one. Somebody named in a team, in a group, as a manager or as a requester needs no entry. |
| `teams`, `groups` | The members of each team and group that the flow names. |
| `starter` | Who submits, when a case does not say. |
| `data` | The values that every case starts from. Give a complete request here, so that a case names only what it is about. |
| `cases` | The cases. |

A case has a `name`, an `expect`, and any of these:

| Key | Holds |
|---|---|
| `starter` | Another requester. |
| `data` | Values on top of the shared ones. `null` takes one away. |
| `actions` | Who does what after the submit: `by`, `outcome`, and `data`, `comment`, `to` and `part` where the action needs them. `part` is the [part of the step](group-decisions.md#several-offices-at-the-same-time) that a person decides for. The person claims the task first where one person completes it. |
| `after` | How long the request then waits, such as `P2D` or `PT4H`. Reminders and the escalation go out. |

After a return to the request form, an action without an `outcome` submits it again.

## What a case can expect

Only what you name is checked.

| Key | Holds when |
|---|---|
| `route` | these are all the steps that the data leads through, in this order; an outcome that ends the request or sends it elsewhere does not change it, so check that with `at` and `done` |
| `skipped` | these are all the steps that a condition skips |
| `parts` | these are all the parts of the step that apply |
| `who` | each step you name goes to these people; `[]` says that nobody can take it; `reviews/legal` names one part of a step |
| `outcomes` | each step you name has these buttons |
| `fields` | each field you name is in this state on this step: `shown`, `hidden`, `required`, `optional`, `locked`, `skipped`; a section is `section:<key>` and can be `collapsed` |
| `emails` | these are all the emails of the case, in any order; `to`, `step` and `kind` can each be left out |
| `at` | the request stands at this step after the actions |
| `waits` | these are the parts that the open step still waits for |
| `done` | the request is done, or with `false` it is not |
| `refused` | the last action is refused, or the submit when there is none: `true`, some words of the reason, or `{ "field": "message" }` for exactly the fields at fault. `true` holds for a wrong reason too, so name the field where you can; `refusal` in the `--json` output is the reason that came |

The kinds of email are `assigned`, `reminder`, `escalation`, `sent back`, `unroutable`, `ended` (an outcome ended the request) and `completed` (the last step is done).

A word that the file format does not have is an error with its place, so a misspelled expectation cannot pass.

## In TypeScript

`defineCases` takes the flow and knows its fields, options and steps:

```ts
import { defineCases } from 'coforms'
import flow from './travel-request.flow.js'

export default defineCases(flow, {
  people: { ana: { manager: 'ben' }, ben: {} },
  teams: { finance: ['bea', 'ravi'], office: ['dora'] },
  starter: 'ana',
  data: {
    destination: 'Bergen, Norway',
    leaves: '2027-03-01',
    returns: '2027-03-03',
    total: 380,
  },
  cases: [
    {
      name: 'a trip above the limit needs a quote',
      data: { total: 900 },
      expect: { refused: { quote: 'is required' }, at: 'request' },
    },
  ],
})
```

The whole file is [`examples/travel-request.cases.ts`](../examples/travel-request.cases.ts). [`examples/event-proposal.cases.json`](../examples/event-proposal.cases.json) tests a committee, and [`examples/supplier-contract.cases.json`](../examples/supplier-contract.cases.json) tests a step with parts.

## In a pull request

`coforms flow test <folder>` runs every flow in the folder that has cases beside it. It exits with 0 when every case holds and with 1 when one does not or a file cannot be read. `--json` gives the result for another tool.

This is a GitHub Actions job for a repository that keeps its forms in `flows/`:

```yaml
jobs:
  forms:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/checkout@v4
        with: { repository: 4esv/coforms, path: coforms }
      - uses: pnpm/action-setup@v4
        with: { version: 10.7.1 }
      - uses: actions/setup-node@v4
        with: { node-version: 26 }
      - run: pnpm install --prod --frozen-lockfile --ignore-scripts
        working-directory: coforms
      - run: node coforms/cli/main.ts flow test flows
```

With the container image it needs no Node: `docker run --rm -v "$PWD/flows:/flows" -w /flows coforms:local flow test`.
