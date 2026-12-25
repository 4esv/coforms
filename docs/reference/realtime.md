# Realtime

The channel that says when something changed, as WebSocket and as Server-Sent Events. The full schemas are in the OpenAPI document.

## The realtime channel (WebSocket)

`GET /api/v1/realtime`

The primary realtime transport: a WebSocket upgrade on this path, authenticated like a request (the session cookie or a bearer token). The messages are `schemas/realtime/v1.json`: `hello` and `welcome` agree the protocol version, a subscription names one instance, one flow or the own inbox and is authorized when it opens, a change carries the seq and the type of a new event and no payload, and presence travels both ways. The client builds the URL from this operation and opens the socket itself.

## Stream the changes of one instance, one flow or yourself (Server-Sent Events)

`GET /api/v1/realtime/events`

The Server-Sent Events fallback of the realtime channel. The stream names one instance, one flow or, with `person=me`, the tasks and the notifications of the caller, is authorized when it opens, and sends `welcome`, then every `changed` and `presence` message of the scope as `schemas/realtime/v1.json` describes them, with a `ping` every 25 seconds. A change carries no payload: the client reads through the API. The WebSocket channel at `/api/v1/realtime` is the primary transport and carries presence both ways; it is not an HTTP operation and is described by the schema.

Parameters: `instance`, `flow`, `person`.
