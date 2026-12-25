# CoForms

<!-- description: CoForms is a self-hosted system for requests that several people decide on. People act on their work and see where each request stands. A form is also a file, with an API, a CLI and tests. -->

CoForms is a self-hosted system for requests that need several people. Somebody fills in a form, each step goes to the people who have to decide, and everyone involved can see where the request stands and why.

<picture>
  <source srcset="assets/requests-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/requests-light.webp" alt="The list of requests on a desktop: number, subject, form, status, who each one is assigned to and when it is due, with views and filters above." width="1440" height="900">
</picture>

An administrator builds a form in the browser. A developer can edit the same form as a file, run its tests in a pull request and push it. Both work on one draft, and both can publish it.

## Start

- [The demo](https://coforms.aesv.io/demo/): a university with 48 people and about 380 requests, in your browser, with nothing to install.
- [Try it](try.md): the same university on your machine. It needs Docker.
- [Concepts](concepts.md): the words that every page here uses, in one travel request.

## What you can do

| You want to | Read |
|---|---|
| build a form in the browser | [Build a form](builder.md) |
| show, require or lock fields by a condition | [Fields and conditions](forms.md) |
| send a step to a manager, a team or the person named in a field | [Who a step goes to](routing.md) |
| approve, sign, comment, return, take over or undo | [Act on work](acting.md) |
| let a committee decide | [Group decisions](group-decisions.md) |
| find requests, and act on many of them | [Lists and reports](board.md) |
| let an assistant prepare your work, and decide yourself | [Agents](agents.md) |
| see which step takes long | [Reports](board.md#reports) |
| keep a flow in a repository | [A flow as a file](flow-files.md) |
| show in a pull request that a change keeps the route | [Test a flow](test-a-flow.md) |
| start or read requests from a program | [API](api.md) |
| let an AI assistant fill in, look up and prepare | [Use an AI assistant](mcp.md) |
| tell another system that a step is done, or fill a field from one | [Connections](connectors.md) |
| run it for real | [Deployment](deployment.md) |

## Principles

1. Nobody blocks anybody.
2. Manual actions are reversible. Everything is logged.
3. The engine is the product. The interface is a client of its public API.
4. No work is lost, also on a bad network.
5. No mysteries. All changes are visible, attributed and in order.

The scope and the invariants are in the [MVP charter](../MVP.md), and the acceptance tests in the [user stories](../STORIES.md).
