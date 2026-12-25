# Connections

The other systems that forms read from and send to. The full schemas are in the OpenAPI document.

## List the connectors

`GET /api/v1/connectors`

Every configured connector with its operations and the parameters each one takes. A principal with `org.connectors` on `org` also reads the definition, whether the installation holds the secret it names, and the last calls. A principal with `flow.build` on any flow reads the names, to choose one in the builder. No answer holds a secret.

## Run one read and show its answer

`POST /api/v1/connectors/{connector}/operations/{operation}/try`

Run a `read` operation now and answer what the other system said, for a principal with `org.connectors` on `org`. An operation that writes is refused (400). The log records the call with its outcome and never the answer.

Parameters: `connector` (required), `operation` (required).
