# Sign-in and session

How a browser, a terminal and a demo visitor sign in, and who the caller is. The full schemas are in the OpenAPI document.

## Start a sign-in

`GET /api/v1/auth/login`

Answers 302 to the identity provider's authorization endpoint, with the state and the PKCE challenge of this attempt. The request creates no session; the callback creates it. `returnTo` is the relative path that the visitor came from, so the sign-in puts the browser back on the same location. A server on the demo directory answers 303 to the page `/sign-in` of the interface instead, which lists the demo people. A visitor chooses one and becomes that person. A server with a demo key asks for it there, until the visit carries it once.

Parameters: `returnTo`, `key`.

## How a person signs in to this installation

`GET /api/v1/auth/options`

What the sign-in page shows before anybody has a session: the kind of sign-in, the name of the organization and, on a demo server, the people to choose from. A demo server with a key names nobody until the visit carries the key.

## Finish a sign-in

`GET /api/v1/auth/callback`

The identity provider redirects here with the code and the state of an attempt that `login` started. The server exchanges the code, validates the issuer, the audience, the nonce, the signature through the JWKS and the expiry, creates the session row in PostgreSQL, rotates the session id and sets the `coforms_session` cookie, then answers 302 to the `returnTo` that the attempt recorded. A failed exchange creates no session: it answers 401, or 303 to the page `/sign-in` with the problem when the request accepts HTML.

Parameters: `code` (required), `state` (required).

## Become one of the demo people

`POST /api/v1/auth/demo`

Opens a cookie session as one person of the demo directory, and ends the session that the request carried. This is the first sign-in and also the switch between people. A request from another origin is refused. A request that carries a live session also needs its CSRF token. A request without one needs the demo key when the server has one: in the body, or as the cookie of an earlier visit. A form post answers 303 to `returnTo` instead of the session.

## Give the key of a demo server

`POST /api/v1/auth/demo/key`

Checks the demo key before a person is chosen and keeps a proof of it in a cookie, never the key. A request from another origin is refused.

## End the session

`POST /api/v1/auth/logout`

Revokes the session row and ends the identity provider session, so the cookie stops authenticating at once and a deprovisioned user cannot continue. The request carries the session cookie and the CSRF token that `readSession` returned, and the response is 204 with no body.

## Describe the device sign-in of the CLI

`GET /api/v1/auth/cli`

Which identity provider and which client the `coforms` CLI signs in with. The CLI requests a device code at the device authorization endpoint, shows the person the verification URL and the user code, and polls the token endpoint until the person approved (RFC 8628). The answer is public, because a sign-in has no credential yet, and it names no secret: the CLI client is a public client.

## Read the signed-in principal

`GET /api/v1/session`

The principal of the current session, the absolute expiry and the CSRF token that a state-changing request carries. The principal id is the identity provider's subject: it is the immutable ID that a grant names, never a name or an email address. The browser and the CLI read the same session through this path, because the cookie and the bearer token map to one principal and one session row.
