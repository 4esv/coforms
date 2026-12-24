# CoForms

<!-- description: CoForms is a self-hosted system for forms with steps, approvals and routing. People act on their work and see where every submission stands. A flow is also a file, with an API, a CLI and tests. -->

CoForms is a self-hosted system for forms that go through several people. A person sends a request, each step goes to whoever must act on it, and everyone involved can see where it stands and why.

<picture>
  <source srcset="assets/board-dark.webp" media="(prefers-color-scheme: dark)">
  <img src="assets/board-light.webp" alt="The board of a travel request form on a desktop: a column for each step, with how many submissions wait, for whom and for how long." width="1360" height="860">
</picture>

A coordinator builds a form in the browser. A developer can edit the same form as a file, run its tests in a pull request and push it. Both work on one draft, and both can publish it.

## Start

- [Try it](try.md): a museum with 13 people and 58 submissions on your machine. It needs Docker.
- [Ten minutes through the demo](tour.md): ask, approve, send back, decide with others, sign and build, as the people of that museum. A phone is enough.
- [Concepts](concepts.md): the words that every page here uses, in one travel request.

## What you can do

| You want to | Read |
|---|---|
| build a form in the browser | [Build a form](builder.md) |
| show, require or lock fields by a condition | [Fields and conditions](forms.md) |
| send a step to a manager, a team or the person named in a field | [Who a step goes to](routing.md) |
| approve, sign, comment, send back, take over or undo | [Act on work](acting.md) |
| let a committee decide | [Group decisions](group-decisions.md) |
| see where submissions wait, and who has them | [The board](board.md) |
| see which step takes long | [A form over time](board.md#a-form-over-time) |
| keep a flow in a repository | [A flow as a file](flow-files.md) |
| show in a pull request that a change keeps the route | [Test a flow](test-a-flow.md) |
| start or read submissions from a program | [API](api.md) |
| tell another system that a step is done, or fill a field from one | [Connections](connectors.md) |
| run it for real | [Deployment](deployment.md) |

## Principles

1. Nobody blocks anybody.
2. Manual actions are reversible. Everything is logged.
3. The engine is the product. The interface is a client of its public API.
4. No work is lost, also on a bad network.
5. No mysteries. All changes are visible, attributed and in order.

The scope and the invariants are in the [MVP charter](../MVP.md), and the acceptance tests in the [user stories](../STORIES.md).
