# Security and privacy

<!-- description: How CoForms authenticates, authorizes and protects data: OIDC sign-in, server-side sessions, scopes evaluated only in the engine, private drafts, sealed device copies, an append-only attributed log, redaction as the one deletion, and the rules sandbox. -->

## Sign-in

Every page and every call of the API needs a sign-in. A visitor who is not signed in goes to the identity provider and returns to the same location. Sign-in is OIDC through Keycloak; the built-in user store is the default and there is no self-signup. A form has a setting for access without a sign-in (`anonymous`, and a switch under **Permissions**). The server does not act on it yet and refuses such a visitor.

People and groups are identified by immutable directory IDs, never by names or email addresses, so a renamed person keeps their history and a reused address grants nothing.

## Sessions

Browser sessions are server-side, with an idle limit (30 minutes by default) and an absolute limit (12 hours), a CSRF token on every write, and a cookie that scripts cannot read. Stored refresh tokens are sealed with a per-installation key that `coforms init` writes. The CLI holds a bearer token per server and refreshes it before each command. Sign-out revokes the session and destroys the device's sealed drafts and their key, and the reads that the device kept for a time without a connection. When a session ends and another person signs in in the same tab, the copies of the first go before the page opens. An open realtime connection proves its session and its rights again every 30 seconds, and the pages of a person whom an administrator deactivates read again at once.

## The demo directory

A server with `identity.provider = "demo"` has no real sign-in ([The demo server](demo.md)). Every visitor can act as every demo person, the administrator included. Use it for evaluation only and keep real data out of it.

- The server refuses the demo directory on a database that Keycloak people have used, and refuses Keycloak on a demo database. Nobody can open a real installation this way.
- A demo takes people with addresses of example domains only, such as `name@example.org`, so nobody can make it write to a stranger. Its log and its files stop at 64 MiB, and the server then refuses writes until the owner starts it again from nothing.
- `identity.demoKey` keeps strangers out of a public demo. The server compares it in constant time and never logs it, and the cookie holds a proof, not the key. The server takes the key out of the address before the page loads. A key in a link still shows in the access log of a reverse proxy that keeps addresses ([`deploy/caddy.example`](../deploy/caddy.example) hides it), so treat it as a door code and not as a password.
- A choice of person is a write: the server refuses it from another origin, and a switch needs the CSRF token of the session it ends. Everything after the choice is authorized as in any installation.

## Authorization

Authorization is a pure function of grants, scope and resource, and only the engine evaluates it. The interface and the CLI never decide; they show the server's answer, and a refusal names the scope that would allow the action. Presets in the interface expand to scopes when a grant is made; the engine stores and lists only scopes.

A target of a step may claim its tasks; the `step.outcome:` scopes decide which outcomes the holder may choose. A requester can always read their own requests. An administrator holds `org.grants` on the organization.

## Agents

A program that works for a person has a key of its own, with a name, a few permissions, a list of forms and an end date. It has no grants: each call is held against the rights of its person at that moment, less what the key does not allow. No key can choose an outcome, sign, publish, change access or undo. The database holds a hash of the key, the log names the person and the agent on each change, and the agents of a person end with the person. [Agents](agents.md#for-a-security-review) has the whole of it, with what it does not protect against. An AI assistant connects at `/mcp` with such a key and with nothing else; what it reads goes to the company that runs it ([Use an AI assistant](mcp.md#what-leaves-your-installation)).

## Drafts are private

A draft is private to its author until it is submitted. Others see activity status ("In progress by Sam, last active 2 minutes ago"), never the contents. On the author's device each edit is sealed with a session key (AES-256-GCM through Web Crypto) before it is stored, and thirty idle minutes or a sign-out destroy the key and every ciphertext.

## Who sees which field

A person sees the fields of their own steps. The requester has the request form, and a person has each step that they were an assignee, a holder or a decider of. A field is visible to them when one of those steps shows it. A holder of `instance.read` on the form has every step ([ADR 0021](adr/0021-what-a-person-sees.md)).

The engine has one function for this, and every read asks it: the request, open or finished, the PDF, the signatures, the CSV file, the log, the timeline, the change feed, the state and the comments about a field. The PDF of a step that was never yours is refused. The comment of a return or a decision belongs to the decision, so everybody who may read the request reads it: "approved with conditions" says nothing without the conditions. It is no answer of a hidden step. A step with `commentReaders: "deciders"` keeps its comments with the people who decide on it, their author, and the requester when the request comes back to them. The comment that ended a request reaches everyone who reads it. An email holds the subject of the request as its reader sees it, and the answers that the form names in `emailFields` when the reader sees them. No other answer leaves in an email ([ADR 0034](adr/0034-what-an-email-holds.md)).

Three things stay visible to everyone who may read the request: who has or had a task, the outcomes, and the reason of a takeover, a reassignment or a close. A rule that shows a field because of a hidden one says something about the hidden one.

## Who reads a comment

Whoever may read a request reads its comments, except a comment about a field that they do not see. A comment for the people who decide is absent for everybody else in the conversation, the timeline, the change feed, the log, the message list and the realtime channel, which does not even say that one was written. The person who started the request never reads it, also when they are an administrator. No PDF holds one. A comment can name only a person who may read it; the server refuses any other name (VT-8, I8, ADR 0019).

## The server does not trust the client

Every rule and every validation runs again on the server each time somebody submits. A step completion records only the values of the fields the step made editable.

The interface page has a content security policy: it runs the scripts of its own server, talks to no other host and is shown in no frame. A return path after a sign-in never leaves the server, and a body holds at most 1 MiB, except the upload of a file.

## Files

What a person attaches is untrusted. The server reads the type from the first bytes, takes only a short list of types, and refuses a file whose name says something else. No HTML, SVG, script, program or document with macros is taken. A file is served as a download, with `nosniff`, no cache and a policy that runs no script; only a PDF or an image can be shown in the browser. CoForms does not scan for malware, and it stores a content in the database as it came (ADR 0031).

Whoever reads the field reads the file, and nobody else does: a field that a person may not see answers as if it held none. A client can only put a file into a field that was uploaded for that field of that request.

## The log

Every change is attributed, versioned and appended to one log in one global order. Nothing is edited in place and nothing is deleted: an undo adds a compensating event. A device without a connection gives a change its own time, so the log also keeps when the server received it (`receivedAt`). The timeline says "made offline" with that time when the two are more than five minutes apart, so nobody can date a decision back unseen. The log is the audit record, and the timeline and the change feed are views of it. Reads of the log are authorized per event: a person reads the events of the instances they may read, the configuration changes of the flows they may follow, and every event with `org.grants`. What an event says is what the person may see of the request: `org.grants` without `instance.read` shows that a step was completed, and not the values. What somebody typed into a draft and did not send is in the log for them alone.

The one exception the design reserves is **redaction**: a legal deletion is a redaction event that requires `org.redact`, is attributed, and is not reversible. One kind exists: `file.redacted@1` removes the content of an attached file and keeps its name and digest (`coforms instance redact-file`).

## Signatures

A signature field ([Forms](forms.md#signatures)) records the acting principal of the session, the server's time and a SHA-256 hash over the form version and the values the signer saw. Nobody can sign for another person through the API: a client cannot name a signer or a time, and a takeover, a reassignment or a dry run never makes one. Each read recomputes the hash over the values that the server holds. The server also compares the events of the request with the database each time it shows the request or its PDF, so an edit made directly in the database shows as changed. A person who can write to the database can also rewrite the hash; to detect that, keep copies of the log elsewhere. A drawing is stored as numbers and never as markup. A reader who may not see every signed field gets no hash, because a short answer could be guessed from it.

## Dry runs

A dry run stores nothing of its run and never shows in live views. Running as another person requires `org.impersonate`, and the log records each use, so impersonation is always visible.

## Rules

Conditions are JSON expression trees evaluated by a pure function of the engine: no I/O, no clock, no network.

A TypeScript rule comes from a person with `flow.build`, and the server still treats it as hostile. It runs in QuickJS compiled to WebAssembly (ADR 0008), inside a memory of its own:

- **No way out.** The rule's global scope holds the plain language and nothing of the server: no `process`, no `require`, no `fetch`, no timers, no `Date`. While it runs, any call from the WebAssembly to its host ends the rule.
- **A limit on work, also in native code.** The server adds a counter to the WebAssembly at every function and every loop when it starts, so a slow regular expression or a search over a huge array stops like an endless loop does. The memory is fixed when the process starts and cannot grow.
- **Nothing stays.** The memory is put back to the same bytes before each evaluation, so a rule cannot leave anything for the next one, of its own flow or of another.
- **No guess.** A rule that gives no answer refuses the request and is named.

A rule sees every value of the instance and the acting person's id, also values that the step does not show to that person. Its only output is `true` or `false`, but the author chooses what follows from it. A rule at its limit occupies the server for about a tenth of a second, and the rules of a step together for twice that, so give `flow.build` to people you trust with the availability of the service.

## Flow files

A `.flow.ts` or `.cases.ts` file is a program. `coforms` runs it on your machine, or in your CI, with your rights, before it sends the definition that comes out. The server never runs it. Read a file from somebody else before you push, validate or test it, as you would any script.

## Connectors

A connector definition on the log names a secret and never holds it. The value and the one origin that may receive it live in the installation configuration ([ADR 0015](adr/0015-connector-secrets.md)), and a call records its outcome, never a body or a driver message. SQL values are always bound parameters, and a flow definition holds no SQL. A holder of `org.connectors` chooses URLs that the server calls. Private and metadata addresses are refused after the name is resolved, unless the installation names them in `connectors.privateHosts` ([ADR 0024](adr/0024-connector-destinations.md)).

## Deployment

The service runs as an unprivileged user, refuses to start on an invalid configuration, and keeps secrets in the configuration file (mode `0600`) or the environment, never in the repository. Change every default password of the Compose stack before it faces a network, terminate TLS at a reverse proxy, and back up Keycloak with the store. See [Deployment](deployment.md).

## Reporting a vulnerability

Open a private security advisory on the [GitHub repository](https://github.com/4esv/coforms/security/advisories/new). Do not open a public issue for a vulnerability.
