# CoForms documentation

CoForms is approval software for requests that need several people. Somebody fills in a form, each step goes to the people who have to decide, and everyone involved can see where the request stands and why. The last release is 0.1.0, and nobody runs CoForms in production yet. This guide describes the code of today, which is ahead of that release.

## Start here

1. **[Your first form](https://coforms.aesv.io/docs/first-form.md)** goes from nothing to an approved request in the browser. You install nothing.
2. **[Try the demo](https://coforms.aesv.io/docs/try.md)** shows the rest of the product as different people of a made-up university.
3. **[Concepts](https://coforms.aesv.io/docs/concepts.md)** has the words that every page uses, in one travel request.

(Picture: The list of requests on a desktop: number, subject, form, status, who each one is assigned to and when it is due, with views and filters above.)

## Find what you need

| You want to | Read |
|---|---|
| approve, sign, comment, return, take over or undo | [Act on work](https://coforms.aesv.io/docs/acting.md) |
| have somebody decide while you are on leave | [When somebody is away](https://coforms.aesv.io/docs/away.md) |
| find requests, and act on many of them | [Lists and reports](https://coforms.aesv.io/docs/board.md) |
| see which step takes long | [Reports](https://coforms.aesv.io/docs/board.md#reports) |
| build a form in the browser | [Build a form](https://coforms.aesv.io/docs/builder.md) |
| show, require or lock fields by a condition | [Fields and conditions](https://coforms.aesv.io/docs/forms.md) |
| send a step to a manager, a team or the person named in a field | [Who a step goes to](https://coforms.aesv.io/docs/routing.md) |
| let a committee decide | [Group decisions](https://coforms.aesv.io/docs/group-decisions.md) |
| tell another system that a step is done, or fill a field from one | [Connections](https://coforms.aesv.io/docs/connectors.md) |
| keep a form in a repository | [A form as a file](https://coforms.aesv.io/docs/flow-files.md) |
| show in a pull request that a change keeps the route | [Test a form](https://coforms.aesv.io/docs/test-a-flow.md) |
| start or read requests from a program | [Use the API](https://coforms.aesv.io/docs/api.md) |
| let an AI assistant fill in, look up and prepare | [Use an AI assistant](https://coforms.aesv.io/docs/mcp.md) |
| let an agent prepare your work, and decide yourself | [Agents](https://coforms.aesv.io/docs/agents.md) |
| run it for real | [Deployment](https://coforms.aesv.io/docs/deployment.md) |
| know what it does not do | [What CoForms does not do](https://coforms.aesv.io/docs/limits.md) |

## Principles

1. Work never waits for one person: somebody else can take over or reassign a task.
2. A person can undo a decision for a time that the form sets. Everything is logged.
3. The engine is the product. The interface is a client of its public API.
4. No work is lost, also on a bad network.
5. Every change shows who made it and when.

The [scope](https://coforms.aesv.io/docs/mvp.md) has the invariants behind these lines, and the [acceptance tests](https://coforms.aesv.io/docs/stories.md) have the evidence.

## For an agent that reads this

Each page is there as Markdown: put `.md` in place of the last slash of its address. `llms.txt` at the root of the site lists them all, `llms-full.txt` is the guide in one file, and `openapi.json` describes the API.
