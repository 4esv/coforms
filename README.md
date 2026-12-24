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

The version is in `package.json`, and [`CHANGELOG.md`](CHANGELOG.md) lists the changes. Before 1.0.0 a minor version can break something, and the changelog then says how to migrate. No container image is published yet.

[`STORIES.md`](STORIES.md) holds the acceptance tests and the evidence for each. Sign-in goes through Keycloak. Federation with Active Directory or Entra ID is set up there for each installation, and the tests here do not sign in through either.

## Documentation

The guide is in [`docs/`](docs/index.md) and on [4esv.github.io/coforms](https://4esv.github.io/coforms/).

| To | Read |
|---|---|
| learn the words | [Concepts](docs/concepts.md) |
| build a form | [Build a form](docs/builder.md) |
| keep a form in a repository | [A flow as a file](docs/flow-files.md), [Test a flow](docs/test-a-flow.md) |
| use it from a program or a shell | [API](docs/api.md), [CLI](docs/cli.md) |
| run it | [Set it up locally](docs/quick-setup.md), [Deployment](docs/deployment.md), [Operations](docs/operations.md), [Security](docs/security.md) |
| change it | [Contributing](CONTRIBUTING.md), [scope](MVP.md), [decisions](docs/adr/) |

## License

MIT. See [`LICENSE`](LICENSE).
