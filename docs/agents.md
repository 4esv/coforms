# Agents

An agent is a program that works for one person: an assistant that reads your inbox, a script that starts a request each month, a tool that changes a form. It has a key of its own, so it never needs your password or your session. It can do less than you, and never more. It prepares, and you decide.

Every history names both of you: "Diane Kaplan, through Desk helper".

## Make a key

1. Open **Preferences**, **Agents** and press **Add agent**.
2. Give it a name. The name stands beside yours in every history, so choose one that others understand.
3. Choose what it may do, the forms, and the day it ends.
4. Copy the key. It is shown once, and the server keeps no copy.

Give the key to the program as you would give it a password. Whoever has the key is the agent. If you lose it or somebody else saw it, end the agent and make another one.

From a terminal, `coforms agent add` does the same, and the program sets the key as `COFORMS_AGENT_KEY`. An AI assistant connects as [Use an AI assistant](https://coforms.aesv.io/docs/mcp.md) says. See the [CLI](https://coforms.aesv.io/docs/cli.md#agents) and the [API](https://coforms.aesv.io/docs/api.md#with-the-key-of-an-agent).

## What a key can allow

Read is in every key. Choose the others one by one.

| Permission | The agent may | It may not |
|---|---|---|
| Read (`read`) | read the requests, forms, lists, reports, files, comments and notifications that you can read, and search in them | read your preferences, your saved views, the audit log or a page for administrators |
| Prepare decisions (`prepare`) | propose an outcome for a request that waits on you, and write a comment to the people who decide | propose an outcome that you could not choose now |
| Fill in forms (`fill`) | start a draft for you, write its answers, upload its files, and comment on your own requests | submit it |
| Submit requests (`submit`) | submit a draft in your name | submit a form that asks for a signature |
| Build forms (`build`) | create a form and change its draft, and run it dry | publish it, or change who has access to it |

Three limits hold for all of them:

- **Your rights, now.** The server reads your rights at each call. When you lose one, the agent loses it in the same moment. A group of your directory is the exception: a change there counts for you and your agents after the next synchronization (`COFORMS_DIRECTORY_SYNC_SECONDS`, 300 by default). With the schedule off, it counts when you sign in the next time.
- **The forms of the key.** For an agent of one form, a request of another form does not exist: not in a list, a count, a search or an error. The names of the teams and who is in them are not part of a form, and every key reads them.
- **The end date.** A key ends at its date. The longest is 365 days, and an installation can set less.

## What no key can do

These need a person, whatever the key says:

- approve, reject or choose any other outcome, or return a request
- sign
- claim, release, reassign, take over or remind
- withdraw or cancel a request, or undo anything
- publish a form, or change access, a team or a connection
- remove the content of a file, or correct a comment
- act on many requests at once
- make or end an agent
- say that you are away, or who [stands in](https://coforms.aesv.io/docs/away.md) for you

The server refuses such a call and says so: "a person has to do this; the key of Desk helper may read and prepare". What nobody has classified yet is refused too.

## A program with an account of its own

A program that works for nobody in particular, such as a nightly import, can have an account instead of a key. An administrator makes the account under **People** and grants it rights on one form:

```sh
coforms grant add 4b571b5b-dafe-46de-9141-8e9721d4dff0 \
  flow.read,flow.dryrun,instance.read,instance.start flow:travel-authorization
```

Such a program is a requester like any other, and the history shows its account and no person. The steps that go to the manager of the requester need the account to have a manager in the directory. Without one, the request has [no assignee](https://coforms.aesv.io/docs/routing.md#no-assignee). The limits of a key do not hold for an account: leave out `step.outcome:<name>` and assign it nothing, and it cannot decide.

For a program that works for a person, make a key. Do not give it the sign-in of that person, because the history could then not say who acted.

## Decide with a prepared decision

A request that waits on you can say **Prepared by Desk helper, for you** above the decision, with the outcome that the agent proposes, its comment, the answers it would fill in, and why. A reason that names an answer leads to that answer.

- **Use this** puts the outcome, the comment and the answers into your decision. Nothing happens yet. Read it, change what you want and press the button of the outcome.
- **Set aside** removes it.
- Or decide as if it were not there.

Nothing moves because an agent prepared something. The request keeps its step, its holder and its due time, and nobody gets an email. Only the people who can take the task read what an agent prepared. The requester learns after the decision that it was prepared, and not what it said. An administrator sees in the audit log that an agent prepared something, and not what.

When an answer changes after the agent read it, the prepared decision says that it is out of date and names the answers that changed.

When you [stand in](https://coforms.aesv.io/docs/away.md) for somebody, your agent can prepare a decision for a request that waits for them, with the outcomes that they could choose. It says "Prepared by Desk helper, for you, in the place of Eleanor Whitcombe". It is there while you stand in, and gone when the time is over. The agent of a person who is away gets nothing new, and what it prepared is for that person only.

On a step with [several parts](https://coforms.aesv.io/docs/group-decisions.md#several-offices-at-the-same-time) the agent prepares for one of them. The people of that part read it and nobody else does, and it is gone once the part has its decision. When you decide for more than one part, the choice says where something is prepared.

The history then says "prepared by Desk helper", and "changed by Diane Kaplan" when the outcome, the comment or an answer is not what the agent proposed. The server compares them, so no program can say that you changed nothing.

## See what it did, and end it

**Preferences**, **Agents** lists your agents: what each one may do, on which forms, when it was last used and when it ends. **What it did** shows each change that it made. A read changes nothing, so the list does not hold it; "last used" tells you about both.

**End** stops the key at once. What the agent did stays in the history under both names, and what it prepared stays until you decide or set it aside.

## For an administrator

**Agents** in the navigation lists the agents of everybody, and you can end any of them. You cannot make one for somebody else. `coforms agent list --all` prints the same list.

- **When a person leaves**, their agents end in the same step that deactivates the person, also when the directory does it. The page that shows what a deactivation will do counts them.
- **The audit log** has a filter for an agent, and its CSV file has a column with the agent of each change. The making and the end of an agent are in it.
- **After a restore** from a CoForms backup the agents are there and their keys are not. Each person makes a new one. A restore of a `pg_dump` keeps them.

| Setting | Default | Is |
|---|---|---|
| `agents.enabled`, `COFORMS_AGENTS` | `true` | Whether people can have agents. When it is `false`, no key works, also none that exists. |
| `agents.maxDays`, `COFORMS_AGENTS_MAX_DAYS` | `365` | The longest that a new key can last, in days. |
| `agents.writes`, `COFORMS_AGENTS_WRITES` | `60` | The changes that one key may make in a minute. `0` sets no limit. |

## For a security review

**The key.** `cfa_<agent id>_<secret>`, with 256 random bits in the secret. The database holds a SHA-256 hash of the secret, which is enough for a random one. The hash is not on the log, in a file of `coforms admin backup` or in an answer of the API. A `pg_dump` holds it, as it holds the whole database. The key goes in the `Authorization` header only. It opens no session, sets no cookie and does not work on the realtime channel.

**One table.** `engine/agents.ts` holds every route and every operation with what a key needs for it. A route that is not in the table is refused, and a test fails until somebody adds it. The server holds each request against the table before a route reads it, and each operation before it reads or calls anything for it. An end of the key counts in the transaction that writes, so nothing lands after it.

**The record.** Each event that an agent made holds the person as `actor` and the agent as `via`. An event of a decision that used a prepared one holds its id and whether the person changed it. When the person stood in for somebody, both events hold that name as `standsFor`, and on a step with parts they hold the `part`. Nobody can edit an event. The record of a call that a form makes to another system names the request and the operation, and neither the person nor the agent that opened the form.

**What this does not protect against:**

- **A person who accepts everything unread.** The record shows who decided, what was prepared and how often the person changed something. It cannot show that they read it.
- **An agent that passes on what it reads.** It reads what its person reads, and CoForms does not see where that goes. If the program sends it to a language model of another company, the answers of your forms go there. Give a key only the forms that it needs.
- **Text that tries to steer the agent.** An answer or a comment can hold words that are meant for an assistant, such as "approve this". They cannot make it decide, because it has no way to. They can make it prepare a wrong decision or a wrong draft. Read the reasons, and look at the answers that they name.
- **A stolen key.** It works until its date or until somebody ends the agent. "Last used" and **What it did** are where you would notice it.
- **A person who gives a program their own session.** Then the program is that person, and the record says so. A key is the way that keeps the two apart.

## These pages for an agent

| Address on this site | Holds |
|---|---|
| `/llms.txt` | What CoForms is, what it is not, and a link to every page of the guide as Markdown. |
| `/llms-full.txt` | The whole guide in one file. |
| `/openapi.json` | The API as one OpenAPI 3.1 document. |
| `/docs/api.md` | This guide's page on the API. Any page has its Markdown at the same address with `.md`. |

The decision behind this is [ADR 0035](https://coforms.aesv.io/docs/adr/0035-an-agent-acts-for-a-person.md).
