# Connectors

A **connector** is a system that CoForms calls: an HTTP API of the registrar, for example. An administrator configures it; the worker calls it.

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

## Calls

Every call has a timeout (10 seconds, or `timeoutMs`, at most 60) and an `Idempotency-Key` header. A side effect keeps one key for all its attempts, so the other system can drop a repeat. A redirect is not followed. A write that fails is tried again with a growing delay, five times in all. Each attempt appends `connector.called@1` with the operation, the time and the outcome, never a request or a response body.

A `GET` or `DELETE` operation sends its parameters in the query; the other methods send them as a JSON body.
