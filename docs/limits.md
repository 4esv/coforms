# What CoForms does not do

<!-- description: What to know before you choose CoForms: the state of the release, what a workflow cannot do, how long data is kept, sign-in, browsers and languages, sizes, support, and the reports and certificates that do not exist. -->

The last release is 0.1.0. The demo and this guide show the code of today, which is ahead of it. Nobody runs CoForms in production yet. Before 1.0.0 a minor version can break something, and the changelog then says how to migrate.

## In a workflow

- **Two branches with steps of their own never run side by side.** [Several offices can decide on one step at the same time](group-decisions.md#several-offices-at-the-same-time), but the next step starts when that one is done.
- **A step that several people decide asks for no answers.** It records approvals. An office that has to fill in a field needs a step of its own.
- **A stand-in covers a person, not a role.** Somebody who is away [names a stand-in](away.md) for some days. The stand-in decides what waits for that person by name, and never signs as them.
- **Times are times on the clock.** A reminder and a deadline count nights, weekends and holidays. There is no calendar of working days.
- **A form checks few things about an answer.** It has to be there, of its kind, not too long and one of the options. You cannot set a lowest or highest number or a pattern for a text, and a [rule](forms.md#rules) shows, hides, requires or locks and does not refuse an answer.
- **One person fills in a form.** Two people cannot write in the same request at once.
- **Nobody can submit without an account.** The builder has a switch for a form that is open to anyone with the link. The server does not act on it yet and asks every visitor to sign in.
- **You decide with a connection.** Without one you can fill in a form and submit it, and it goes out later. The buttons of a decision are off until the connection is back.
- **You decide on the page.** An email has a link and no button that approves. There is no message in Slack or Teams that you can answer; a [connection](connectors.md) can only post one to a channel.
- **A form cannot be deleted or archived.** Take away the right to submit it, and nobody starts a new request.

## Data, deletion and audit

- **Nothing is deleted after a time.** There is no retention period. A request that is done, withdrawn or cancelled stays, and so do its comments and its history.
- **One thing can be removed for good: the content of an attached file.** It needs the scope `org.redact` and a reason, and it has no button ([CLI](cli.md#instances)). An answer that somebody typed, a comment, a name or a whole request cannot be removed. If you have to erase the data of one person on demand, CoForms has no function for it.
- **The audit log holds changes, not reads.** It does not say who looked at a request, saved a list or signed in. Keycloak can record sign-ins.
- **You fetch the audit log.** An administrator filters it and saves it as CSV, and a program reads it through the [API](api.md#reads). CoForms does not send it to another system.
- **The database is not encrypted by CoForms.** Encrypt the disk or the database if you need that. Secrets of connections are in the configuration and not in the database.
- **Files are not scanned for malware.**

## Sign-in and people

- **Sign-in is OpenID Connect through Keycloak, and nothing else.** [Keycloak](deployment.md#identity) can stand in front of Active Directory or Entra ID. A second factor and a sign-in with SAML are a matter of Keycloak and the provider behind it.
- **The tests do not sign in through Active Directory or Entra ID.** They use the directory of Keycloak itself.
- **There is no SCIM.** The worker asks the directory for changes every five minutes, so a person who leaves can still have access for that long. An administrator ends it at once under **People**.
- **One installation serves one organization.**
- **An AI assistant needs a key that a person makes.** An [assistant](mcp.md) on a web page that asks you to sign in with OAuth cannot connect yet.

## Browsers, languages and accessibility

- **The tests use Chromium only.** Nobody has tested CoForms in Firefox or Safari in a way that is written down.
- **The interface and the emails are in English only.** You write a form in the language that you want, and each form has one. Dates follow the browser, or your choice under **Preferences**.
- **The interface shows times in your time zone. Emails and printed requests use the one of the organization, and reports count days in UTC.**
- **There is no accessibility report.** The tests check names, contrast, focus and the keyboard on some of the screens. No test uses a screen reader, and nobody from outside has audited it.
- **There is no app for a phone.** The pages adapt to a small screen.

## Sizes

| What | At most |
|---|---|
| One file | 20 MB, and one file in a field. The [installation](deployment.md) can set another size. |
| Files that one person uploads in 24 hours | 1,000 MB, which the installation can change |
| One form | 200 steps and 2,000 fields |
| One long answer | 50,000 characters |
| Requests in one action on many | 100 |
| Requests in one CSV file from the list | 10,000 |
| Attached files in one `coforms admin backup` | 256 MB in all. Above that you use `pg_dump`. |

**Nobody has measured a large installation.** The largest organization that the tests load is the made-up university of the demo, with 48 people and about 390 requests. The server keeps the whole log in memory, so it needs more memory as the log grows. No test measures the speed with many people at once.

## What you bring

- **You build the image.** No image and no package is published, so you build both from a copy of the repository.
- **PostgreSQL, Keycloak and a mail server.** You run them, watch them and update them.
- **The backup.** Nothing makes one by itself. [Operations](operations.md#backup) has the two commands, and Keycloak needs its own.
- **SQL Server.** The connector is tested against a stand-in for its driver. PostgreSQL is tested for real.
- **Bounced emails.** CoForms records that the mail server took a message or refused it. It does not read what comes back later.

## Support, reports and certificates

- There is no paid support, no promised time to answer, and no hosted CoForms for real work. Questions and faults go to the [issues](https://github.com/4esv/coforms/issues) of the repository, and a vulnerability goes to a [private advisory](security.md#reporting-a-vulnerability).
- There is no SOC 2 report, no ISO 27001 certificate and no report of a security test by somebody outside the project.
- A [signature](forms.md#signatures) is a record of who signed what and when. It is not a digital certificate and claims no compliance with a law.
- A printed request has one layout, which you cannot change, and CoForms does not fill in a PDF form that you have.

The [scope](../MVP.md#6-out-of-scope) lists what is left out on purpose, with the reasons.
