# CoForms

CoForms is a self-hosted system for requests that need several people: a purchase, a trip, a contract, access to a system. Somebody fills in a form, each step goes to the people who have to decide, and everyone involved can see where the request stands and why. An administrator builds the form in the browser. A developer can keep the same form as a file, test it in a pull request and push it. CoForms has an API for everything that the interface does, and it runs on your own server with PostgreSQL. It is young: version 0.1.0 is out, and nobody runs it in production yet.

<p>
<picture><source srcset="docs/assets/inbox-dark.webp" media="(prefers-color-scheme: dark)"><img src="docs/assets/inbox-light.webp" alt="The inbox of a department chair on a desktop: the requests that wait for a decision by due date, the chosen one beside them, and the buttons Reject, Return for changes and Approve." width="100%"></picture>
</p>
<p>
<picture><source srcset="docs/assets/workflow-dark.webp" media="(prefers-color-scheme: dark)"><img src="docs/assets/workflow-light.webp" alt="The workflow of a travel form in the builder: a box for each step with who decides, when it is due and where each decision leads." width="74%"></picture>
<picture><source srcset="docs/assets/decide-dark.webp" media="(prefers-color-scheme: dark)"><img src="docs/assets/decide-light.webp" alt="A request on a phone, with the answers of the form and the decision at the bottom of the screen." width="24%"></picture>
</p>

## Try it

Open **[coforms.aesv.io/demo](https://coforms.aesv.io/demo/)**. It is the whole of CoForms in your browser: a made-up university with 48 people, ten forms and about 380 requests. There is nothing to install and no account. What you do stays in your browser, and nobody else sees it.

To run a real server that several people share, you need Docker. This builds the image, starts a demo and serves it at `http://localhost:8080`:

```sh
git clone https://github.com/4esv/coforms.git && cd coforms && deploy/demo.sh up
```

The command prints a link with a key. Open it and choose a person. It is the same university, and it has no passwords. [Try it](docs/try.md) says what to do first, and `deploy/demo.sh down --volumes --yes` removes the demo.

## What it does

- **Forms.** Seventeen kinds of field, sections, rows, files, signatures, and conditions that show, require or lock a field.
- **Steps.** A step goes to a person, a team, the manager of the requester or somebody named in the form. One person decides, or all of them, or a number of them. A decision can lead to the next step, back to an earlier one, or to the end.
- **Work.** An inbox, a list of requests with filters, saved views and actions on many rows, comments with mentions, reminders, deadlines, email, and a PDF of each request.
- **Answers.** The history of each request, an audit log, and reports that show which step takes long.
- **Other systems.** A field takes its options from an HTTP API or a SQL database, and a step sends its result to one.
- **Bad connections.** What you type is kept on the device until the server has it.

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

`coforms flow push` makes it the draft on the server, where somebody else can go on in the browser. `coforms flow dry-run` says who a request would go to, and `coforms flow test` runs the [tests](docs/test-a-flow.md) of a form without a server. Here somebody raised the limit in `skipWhen` from 2 days to 5, and the test says who is left out:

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

These files are in [`examples/`](examples/).

## Run it

For real use, CoForms needs PostgreSQL, Keycloak for sign-in (with Active Directory or Entra ID behind it, if you like) and a mail server. [Deployment](docs/deployment.md) has the Compose file, the systemd units and every setting. [Set it up locally](docs/quick-setup.md) starts all of it on your machine, and [Operations](docs/operations.md) covers backup, restore and upgrade.

## What to know before you use it

- The code here is ahead of 0.1.0. [`CHANGELOG.md`](CHANGELOG.md) lists the difference. Before 1.0.0 a minor version can break something, and the changelog then says how to migrate.
- No image and no package is published. You build the image from a checkout.
- A request stands at one step at a time. Several offices can decide on that step [side by side](docs/group-decisions.md#several-offices-at-the-same-time). Branches with several steps of their own do not exist.
- One installation serves one organization.
- The tests do not sign in through Active Directory or Entra ID, and they test SQL Server against a stand-in for its driver. PostgreSQL is tested for real.
- Files are not scanned for malware, and a signature is a record with a trail, not a digital certificate.
- Everybody signs in, nothing is deleted after a time, the interface is in English, and the browser tests use Chromium only.

[What CoForms does not do](docs/limits.md) has the whole list, with sizes, deletion, accessibility and support. [`MVP.md`](MVP.md#6-out-of-scope) lists what is left out on purpose, and [`STORIES.md`](STORIES.md) the acceptance tests with their evidence.

## Documentation

The guide is in [`docs/`](docs/index.md) and on [coforms.aesv.io/docs](https://coforms.aesv.io/docs/), with the API reference and a Markdown copy of each page. `make site` builds all of it.

| To | Read |
|---|---|
| make a form and approve a request, step by step | [Your first form](docs/first-form.md) |
| learn the words | [Concepts](docs/concepts.md) |
| build a form | [Build a form](docs/builder.md) |
| connect another system | [Connections](docs/connectors.md) |
| keep a form in a repository | [A form as a file](docs/flow-files.md), [Test a form](docs/test-a-flow.md) |
| use it from a program or a shell | [API](docs/api.md), [CLI](docs/cli.md), [agents](docs/agents.md) |
| let an AI assistant work with it | [Use an AI assistant](docs/mcp.md) |
| run it | [Deployment](docs/deployment.md), [Operations](docs/operations.md), [Security](docs/security.md) |
| change it | [Contributing](CONTRIBUTING.md), [scope](MVP.md), [decisions](docs/adr/) |

## License

MIT. See [`LICENSE`](LICENSE).
