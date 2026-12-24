# Connectors

<!-- description: Let a CoForms form read option lists and defaults from another system, and write to it when a step completes: HTTP and SQL connectors, their secrets, retries, and what a dry run does with them. -->

A **connector** is another system that CoForms calls: an HTTP API, or a PostgreSQL or SQL Server database. A form can use it in two ways:

- A field [fills its options or its default](#fill-a-field) from a read, such as the budget codes from the finance system.
- A step [calls an operation when it completes](#call-an-operation-from-a-step), such as an order in the finance system after the approval.

An administrator sets a connector up once, with a secret that no form and no log holds. A form then names an operation, never an address or a query. There is no page for it yet: a connector is configured through the API, and `optionsFrom`, `valueFrom` and `calls` are written in the [flow file](flow-files.md). The builder keeps them and says on the field where its answers come from.

## Configure an HTTP connector

A holder of `org.connectors` on `org` posts one operation to `POST /api/v1/operations`. The [API](api.md#start-and-send-a-request) page has the program around it.

```json
{
  "id": "01937a4e-5f10-7000-8000-000000000001",
  "type": "config.connector.changed@1",
  "at": 1767225600000,
  "actor": "<your user id>",
  "payload": {
    "connector": "budget",
    "change": "configured",
    "definition": {
      "kind": "http",
      "url": "https://finance.example.org/api",
      "secret": "finance",
      "operations": [
        { "name": "codes", "access": "read", "method": "GET", "path": "/codes" },
        { "name": "reserve", "method": "POST", "path": "/reserve", "timeoutMs": 5000 }
      ]
    }
  }
}
```

- `id` is a UUID that you choose, and `actor` is the `principal.id` that `GET /api/v1/session` answers.
- Each operation is `read` or `write`. One that declares neither is `write`, so a dry run never executes it.
- A URL holds no user, password or query, and a definition holds no other keys, so no secret reaches the log. A connector without `secret` sends no `Authorization` header.
- A `GET` or `DELETE` operation sends its parameters in the query. The other methods send them as a JSON body.
- `"change": "removed"` with the name of the connector removes it.

The first administrator of a new installation holds `org.connectors`. In an installation from before connectors, an administrator with `org.grants` grants it: `coforms grant add user:<id> org.connectors org`.

## Configure a SQL connector

A SQL connector runs named queries on PostgreSQL or SQL Server. Its definition goes into the same operation:

```json
{
  "kind": "sql",
  "dialect": "postgres",
  "secret": "records",
  "operations": [
    { "name": "advisor", "access": "read", "query": "select advisor from students where id = :user" },
    { "name": "enroll", "query": "insert into enrollments (student, request) values (:student, :idempotency_key) on conflict (request) do nothing" }
  ]
}
```

Each `:name` is a bound parameter: no value becomes part of the SQL text. `:user` is the signed-in person in the read of a form. `:idempotency_key` is the key of a write, the same in every attempt. A write can run again after its answer was lost, so use the key to make a repeat do nothing.

The query of a `read` operation changes nothing. On PostgreSQL it is one statement in a read-only transaction. SQL Server has no read-only transaction, so there a read is one `SELECT` without a word that changes data, in a transaction that is rolled back. A function can still reach outside the transaction, so give a connector that only reads a login that can only read (`db_datareader` on SQL Server).

The tests run the PostgreSQL connector against a real database. SQL Server is tested against a stand-in for its driver only, so try it against your server first.

## Secrets

A definition names a secret. The configuration of the installation holds its value, in the file:

```toml
[connectorSecrets.finance]
authorization = "Bearer …"
origin = "https://finance.example.org"

[connectorSecrets.records]
url = "postgres://coforms_reader:…@db.example.org:5432/records?sslmode=verify-full"
```

or in the environment of the server and the worker:

```sh
COFORMS_CONNECTOR_SECRETS='{"finance":{"authorization":"Bearer …","origin":"https://finance.example.org"}}'
```

For HTTP, `authorization` is the whole `Authorization` header. It is sent only to `origin`: a connector whose URL has another scheme, host or port gets no secret, and its calls fail.

For SQL, the secret is the database URL. A SQL Server URL is `sqlserver://user:password@host:1433/database`. The connection is encrypted and the certificate is checked, unless the URL says `encrypt=false` or `trustServerCertificate=true`.

No API answer, event or log line holds a secret.

## Fill a field

A field takes its options or its default from a `read` operation, named as `<connector>.<operation>`:

```json
{ "key": "code", "control": "select", "label": "Budget code", "optionsFrom": "budget.codes" },
{ "key": "term", "control": "text", "label": "Term", "valueFrom": "records.term" }
```

The server runs the read when a person opens the form, and again when they start, send or complete it, so a value is checked against what the connector answers then. Its one parameter is `user`, the ID of the signed-in person.

| The read answers | Options | Default |
|---|---|---|
| SQL rows | the first column of each row, at most 1000 rows | the first column of the first row |
| A JSON array | each string or number, or the `value` of each object | the first item |
| One JSON string or number | none | that value |

A default applies when the submission starts, to a field of the request form that the start does not set. An HTTP read answers JSON of at most 1 MB.

A read that fails supplies nothing, so the field keeps what the flow file holds. A `write` operation never runs for a field.

## Call an operation from a step

```json
{
  "key": "finance",
  "targets": [{ "team": "finance" }],
  "outcomes": ["approve", "reject"],
  "calls": [
    { "operation": "budget.reserve", "outcomes": ["approve"], "params": { "code": { "var": "code" } } }
  ]
}
```

Each parameter is a [JSON Logic](forms.md#one-expression-format) expression over the values of the form and `context`. `outcomes` limits the call to those outcomes. Without it, every completion calls. A flow holds no SQL: a push refuses a `sql` or `query` key and names its path.

The [worker](operations.md#the-worker) makes the call after the step completes, so a slow system holds nobody up. A parameter that reads a value the form does not have makes the call fail with `a parameter is missing`, and the step still completes. An undo cancels the calls that have not run.

## Timeouts, retries and the log

A call has 10 seconds, or `timeoutMs`, at most 60 seconds. A write carries an `Idempotency-Key` header that is the same in every attempt, so the other system can drop a repeat. A write that fails is tried again with a growing delay, five times in all. A redirect is not followed.

Each attempt and each read of a form appends `connector.called@1` with the operation, the time and the outcome, never a request or an answer.

## In a dry run

A [dry run](builder.md#dry-run) makes the reads and none of the writes. The dry-run panel of the builder lists them under **Connector calls**, and a write shows there as "Would have sent" with its values and the outcomes that make it. From a terminal, `coforms flow dry-run --json` holds the same.

The reads of the request form run as the person the dry run acts as, and their defaults take part in the route. A later step has no submitted data in a dry run, so a value that only that step supplies is left out.
