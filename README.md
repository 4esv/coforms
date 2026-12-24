# CoForms

CoForms is a self-hosted system for forms that go through several people: a request, an approval, a committee, a finance check. People see where every submission stands and why, and a form is also a file that a developer can edit, test and push.

<p>
<picture><source srcset="docs/assets/committee-dark.webp" media="(prefers-color-scheme: dark)"><img src="docs/assets/committee-light.webp" alt="A committee step on a phone: two of four people approved, and the buttons are Approve and Reject." width="25%"></picture>
<picture><source srcset="docs/assets/board-dark.webp" media="(prefers-color-scheme: dark)"><img src="docs/assets/board-light.webp" alt="The board of a travel request on a desktop: a column for each step, with who each submission waits for." width="73%"></picture>
</p>

## Try it

The demo needs Docker. It is a made-up museum with 13 people, seven forms and 58 submissions, and it has no passwords: you choose a person and act as them.

```sh
git clone https://github.com/4esv/coforms.git
cd coforms
docker build -f deploy/Dockerfile -t coforms:local .
docker compose -f deploy/compose.demo.yaml up -d --wait
```

Open `http://localhost:8080`. [Try it](docs/try.md) says the rest, and [Ten minutes through the demo](docs/tour.md) is a path through it that works on a phone.

## A form is a file

Build a form in the browser, or write it. This is all of `time-off.flow.ts`:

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

The types know the fields, so a misspelled one is an error in the editor. `coforms flow push` turns the file into a draft on the server, where somebody else can go on in the browser. `coforms flow pull` writes the draft back as canonical JSON.

A dry run shows where a submission would go. It sends nothing and stores nothing:

```text
$ coforms flow push time-off.flow.ts
pushed time-off.flow.ts (draft version 1, 4 changes)
$ coforms flow dry-run time-off --data week.json --as "Arjun Pillai"
time-off draft, as Arjun Pillai
  request  starter             Arjun Pillai
  manager  manager-of:starter  Owen Trask
  office   team:facilities     Kofi Mensah, Tomasz Zielinski
email: assignment to Owen Trask (manager)
```

A form can have [tests](docs/test-a-flow.md). They run without a server, so a pull request can run them. Here somebody changed the limit from 2 days to 5:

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

These files are in [`examples/`](examples/). Every action has an HTTP API too, which the interface and the CLI use themselves: [`docs/api.md`](docs/api.md).

## Status

This is a working system before its first production use. The version is 0.1.0, and the code here is ahead of it: [`CHANGELOG.md`](CHANGELOG.md) lists the difference under Unreleased. Before 1.0.0 a minor version can break something, and the changelog then says how to migrate.

What works today:

- Build a form in the browser, also two people at once, or as a file, and publish versions of it.
- Send a step to a person, a team, a manager or the person named in a field, to one of them or to all of them.
- Approve, reject, send back, sign, comment, take over, hand on, withdraw and undo.
- Reminders, deadlines and emails, a board, a form over time, CSV and PDF.
- Fill a field from an HTTP API or a SQL database, and write to it when a step completes. This has no page yet; it is set up through the API and the flow file.

What does not:

- **Three known faults** in what is new since 0.1.0, in signatures, the CSV file and connector reads. [`MVP.md`](MVP.md#81-after-010) names the failing test of each.
- **No parallel steps.** A submission stands at one step at a time. Several people can decide on that step.
- **No published package or image.** You build the image from a checkout, as above, and the `coforms` command runs from it.
- **One organization for each installation.**
- **Sign-in needs Keycloak.** Active Directory or Entra ID is connected there. The tests here do not sign in through either.
- **SQL Server** is tested against a stand-in for its driver. PostgreSQL is tested for real.

[`STORIES.md`](STORIES.md) holds the acceptance tests and the evidence for each, and [`MVP.md`](MVP.md#6-out-of-scope) what is left out on purpose.

## Documentation

The guide is in [`docs/`](docs/index.md) and on [4esv.github.io/coforms](https://4esv.github.io/coforms/).

| To | Read |
|---|---|
| learn the words | [Concepts](docs/concepts.md) |
| build a form | [Build a form](docs/builder.md) |
| connect another system | [Connectors](docs/connectors.md) |
| keep a form in a repository | [A flow as a file](docs/flow-files.md), [Test a flow](docs/test-a-flow.md) |
| use it from a program or a shell | [API](docs/api.md), [CLI](docs/cli.md) |
| run it | [Set it up locally](docs/quick-setup.md), [Deployment](docs/deployment.md), [Operations](docs/operations.md), [Security](docs/security.md) |
| change it | [Contributing](CONTRIBUTING.md), [scope](MVP.md), [decisions](docs/adr/) |

## License

MIT. See [`LICENSE`](LICENSE).
