# Connectors

A **connector** is a system that CoForms calls: an HTTP API of the registrar, or its database. An administrator configures it; the worker calls it, and the server reads from it to fill a form.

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

`"change": "removed"` with the connector name removes it. Each operation is `read` or `write`; one that declares neither is `write`, so a dry run never executes it. A URL holds no user, password or query, and a definition holds no other keys, so no secret reaches the log.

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

Each parameter is a JSON Logic expression over the form's values and `context`. `outcomes` limits the call to those outcomes; without it, every completion calls. A parameter that reads a value the form does not have makes the call fail with `a parameter is missing`, and the step still completes. An undo cancels the calls that have not run.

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
