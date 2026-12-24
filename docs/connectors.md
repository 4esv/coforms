# Connections

CoForms can tell another system that a step is done, and take the choices of a field from one. Each such system is a **connection**. An administrator adds it once, and everybody who builds forms picks it by name.

## Add one

Open **Connections** in the navigation, or on a phone in the menu under your name. You see it when you may configure connections (the scope `org.connectors`). There are three ready-made shapes:

- **Webhook**: posts the facts of the submission and the fields you choose to an address, signed.
- **Chat message**: posts a message to a channel through an incoming webhook, as Slack and Mattermost make them.
- **Another system**: any HTTP API. You name what it can do: each operation reads or sends, with its method and path.

A connection can need a secret: a key, a token, or the address of a chat webhook. A secret never goes through this page. The page shows the lines that whoever runs the server adds to its configuration, and says when the secret is missing.

Beside an operation that reads, **Try it** asks the other system now and shows the answer. Under each connection stand its last ten calls and what became of them.

A SQL connection shows here with its queries. You add or change one with the API, below.

## Send something when a step is done

In the builder, select the step and open **When this step is done, send**.

1. Pick where to send it.
2. Pick the answers that send it. Without a choice, every answer does.
3. Pick what each value is: a fact of the submission (its number, form, step, answer or link), a field of the form, or a text.

In a text, `{{destination}}` stands for the answer to the field `destination`, and `{{number}}`, `{{form}}`, `{{step}}`, `{{outcome}}` and `{{link}}` for the facts. **Put an answer in the text** writes them for you. An answer that nobody gave leaves its place empty.

## Take the options of a field from another system

Select a field with choices and use **Take the options from**. The list in the form stays as the fallback for when the other system does not answer.

## See whether it arrived

The page of a submission lists what was **Sent to other systems** and whether it arrived. A call that fails is tried five times, with a growing delay. After that, a person who may reassign its tasks or configure connections presses **Send again**. A call that arrived cannot be sent twice.

A demo calls no other system. It shows what would go out and says that it was not sent.

## For developers

## Configure a connector

A holder of `org.connectors` on `org` posts one operation to `POST /api/v1/operations`:

```json
{
  "id": "01937a4e-5f10-7000-8000-000000000001",
  "type": "config.connector.changed@1",
  "at": 1767225600000,
  "actor": "user:ada",
  "payload": {
    "connector": "sis",
    "change": "configured",
    "definition": {
      "kind": "http",
      "url": "https://sis.example.edu/api",
      "secret": "sis",
      "operations": [
        { "name": "student", "access": "read", "method": "GET", "path": "/student" },
        { "name": "enroll", "method": "POST", "path": "/enroll", "timeoutMs": 5000 }
      ]
    }
  }
}
```

`"change": "removed"` with the connector name removes it. `purpose` says in up to 200 characters what the connector is for. An operation's `params` names the parameters it takes, so the builder can ask for them. Each operation is `read` or `write`; one that declares neither is `write`, so a dry run never executes it. A URL holds no user, password or query, and a definition holds no other keys, so no secret reaches the log.

The first administrator of a new installation holds `org.connectors`. In an existing installation, an administrator with `org.grants` grants it.

## Secrets

A definition names a secret; the installation configuration holds its value, in the file:

```toml
[connectorSecrets.sis]
authorization = "Bearer …"
origin = "https://sis.example.edu"
```

or in the environment of the server and the worker:

```sh
COFORMS_CONNECTOR_SECRETS='{"sis":{"authorization":"Bearer …","origin":"https://sis.example.edu"}}'
```

An HTTP secret has an `origin` and at least one of these:

| Key | What the server does with it |
|---|---|
| `authorization` | sends it as the `Authorization` header |
| `signingKey` | signs each request (see below) and never sends the key |
| `path` | adds it to the address, for a chat webhook whose address is itself the secret |

`authorization` is the whole `Authorization` header. It is sent only to `origin`: a connector whose URL has another scheme, host or port gets no secret and its calls fail. No API answer, event or log line holds the value.

## Addresses in your network

A call to a loopback, private, link-local or cloud metadata address is refused, also when a name points to one ([ADR 0024](adr/0024-connector-destinations.md)). A person who may write a connector could otherwise make the server read what only the server can reach. Name the hosts that connectors may call:

```toml
[connectors]
privateHosts = ["erp.internal.example.org", "10.20.0.0/16"]
```

or `COFORMS_CONNECTOR_PRIVATE_HOSTS=erp.internal.example.org,10.20.0.0/16`. The `origin` of a secret is allowed without this. A demo server calls no other system and takes no connector: the change is refused with the code `demo-connectors`.

## Calls

Every call has a timeout (10 seconds, or `timeoutMs`, at most 60) and an `Idempotency-Key` header. A side effect keeps one key for all its attempts, so the other system can drop a repeat. A redirect is not followed. A write that fails is tried again with a growing delay, five times in all. Each attempt appends `connector.called@1` with the operation, the time and the outcome, never a request or a response body.

A `GET` or `DELETE` operation sends its parameters in the query; the other methods send them as a JSON body.

## Check a signed request

With a `signingKey`, each request has this header:

```
X-CoForms-Signature: t=1767225600,v1=5f1c…
```

`t` is the time in seconds. `v1` is the HMAC-SHA-256 of `<t>.<body>` with the key, in lowercase hex. Use the raw body, before any parsing. A request without a body signs `<t>.<path and query>`. Compare in constant time and refuse an old time:

```js
import { createHmac, timingSafeEqual } from 'node:crypto'

export function isFromCoForms(header, rawBody, key) {
  const [, t, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '') ?? []
  if (t === undefined || Math.abs(Date.now() / 1000 - Number(t)) > 300) return false
  const mac = createHmac('sha256', key).update(`${t}.${rawBody}`).digest()
  return timingSafeEqual(mac, Buffer.from(v1, 'hex'))
}
```

The `Idempotency-Key` header stays the same when a call is tried or sent again, so keep the keys you have handled. The body of the ready-made webhook is one flat object:

```json
{
  "number": "3F2A91",
  "form": "travel-request",
  "step": "manager",
  "outcome": "approve",
  "link": "https://forms.example.edu/?flow=travel-request&instance=3f2a91…",
  "destination": "Lyon"
}
```

A chat webhook is a connector with `path` in its secret and the operation `{ "name": "message", "method": "POST", "path": "/", "params": ["text"] }`.

## SQL connectors

A SQL connector runs named queries on PostgreSQL or SQL Server.

```json
{
  "kind": "sql",
  "dialect": "postgres",
  "secret": "records",
  "operations": [
    { "name": "advisor", "access": "read", "query": "select advisor from students where id = :student" },
    { "name": "enroll", "query": "insert into enrollments (student, request) values (:student, :idempotency_key) on conflict (request) do nothing" }
  ]
}
```

The secret is the database URL:

```toml
[connectorSecrets.records]
url = "postgres://coforms_reader:…@db.example.edu:5432/records?sslmode=verify-full"
```

A SQL Server URL is `sqlserver://user:password@host:1433/database`. The connection is encrypted and the certificate is checked, unless the URL says `encrypt=false` or `trustServerCertificate=true`.

Each `:name` is a bound parameter: no value becomes part of the SQL text. `:idempotency_key` is the key of the side effect, the same in every attempt. A write can be tried again after its answer was lost, so use the key to make a repeat do nothing.

A query of a `read` operation changes nothing. On PostgreSQL it is one statement in a read-only transaction. SQL Server has no read-only transaction, so there a read is one `SELECT` without a word that changes data, in a transaction that is rolled back. A function can still reach outside the transaction, so give a connector that only reads a login that can only read (`db_datareader` on SQL Server).

## Call a query from a flow

A step calls an operation when it completes. A flow never holds SQL: validation refuses a `sql` or `query` key and names its path.

```json
{
  "key": "registrar",
  "outcomes": ["approve", "reject"],
  "calls": [
    { "operation": "records.enroll", "outcomes": ["approve"], "params": { "student": { "var": "studentId" } } }
  ]
}
```

Each parameter is a JSON Logic expression over the form's values and `context`: `step`, `outcome`, `user`, `form` (the slug), `submission` (the id), `number` and `link`. The outcome of the request form is `submit`. `cat` joins its operands to one text, and leaves an answer that nobody gave empty:

```json
{ "text": { "cat": ["Trip to ", { "var": "destination" }, " is approved. ", { "var": "context.link" }] } }
```

The log holds a link as `coforms:/?flow=…`, and the worker puts the public URL in its place when it sends. A dry run has no submission yet, so its values have no number and no link. `outcomes` limits the call to those outcomes; without it, every completion calls. A parameter that reads a value the form does not have makes the call fail with `a parameter is missing`, and the step still completes. An undo cancels the calls that have not run.

## Fill a field from a read

A field can take its option list and its default from a `read` operation:

```json
{ "key": "advisor", "control": "select", "optionsFrom": "records.advisors" },
{ "key": "term", "control": "text", "valueFrom": "records.term" }
```

The server runs the read when a person opens the form, and again when they start, submit or complete, so a value is checked against what the connector answers then. Its one parameter is `user`, the signed-in person: a SQL query names it as `:user`.

| The read answers | Options | Default |
|---|---|---|
| SQL rows | the first column of each row, at most 1000 rows | the first column of the first row |
| A JSON array | each string or number, or the `value` of each object | the first item |
| One JSON string or number | none | that value |

A default applies when the instance starts, to a field of the request form that the start does not set. An HTTP read answers JSON of at most 1 MB.

An operation that writes never runs for a form. A read that fails supplies nothing, so the field keeps what the definition holds. Each read appends `connector.called@1` with the operation, the time and the outcome, never the answer.

## In a dry run

A dry run makes the reads and none of the writes. The reads of the request form run as the person the dry run acts as, and their defaults take part in the route. A step call that reads runs too, and the result shows its outcome. Every other call shows as "Would have sent" with the operation, the step, the values it would send and the outcomes that make it. A later step has no submitted data in a dry run, so a value that only that step supplies is left out.

## The API

| Operation | What it does | Who |
|---|---|---|
| `GET /api/v1/connectors` | The names, operations and parameters; for `org.connectors` also the definition, whether the secret is set, and the last ten calls | `flow.build` on any flow, or `org.connectors` |
| `POST /api/v1/connectors/{connector}/operations/{operation}/try` | Runs one `read` now and answers it. A write is refused | `org.connectors` |
| `GET /api/v1/instances/{id}/calls` | What a submission sent, with status, attempts and last error | who may read the submission |
| `POST /api/v1/instances/{id}/calls/{call}/retry` | Queues a failed call again, with the same key, and records `connector.retried@1` | `task.reassign` on the flow, `org.connectors` or `org.grants` |

[ADR 0023](adr/0023-connections.md) has the reasons.
