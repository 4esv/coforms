# 0034: An email holds the subject, and the answers that the form names

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | SE-2, OU-1, A4, I6, I8, DF-1, DF-5, ADR 0021, ADR 0026 |

## Context

An email named the form, a part of an id and a time in UTC, and no answer of the form. A person with many requests could not tell two of them apart in an inbox, and nobody could decide what to open first. But an email leaves the product: it stays in a mailbox, is forwarded, and no change of access reaches it.

## Decision

**The subject goes out.** An email says the number and the subject of the request (ADR 0026), as the reader of that email sees the subject. The worker asks the engine at the time of the send. A person who may not read the request any more gets the number and the title of the form alone.

**Another answer goes out only when the form says so.** A definition can have `emailFields`, one to six field keys, for example the total and the department. An email to a person who has to act holds the ones that the steps of this person show (ADR 0021). A file, a table and a signature cannot be named. The setting changes who can read an answer, so a change needs `flow.build`, as a structural change does (DF-5).

**One set of words.** `engine/wording.ts` gives the names of outcomes, states, dates and amounts to emails and to the printed request. The interface keeps its own table, because it reads the public API only (I12), and a test compares the two.

**The time of the organization.** The server does not know the zone of a reader. `timeZone` in the configuration is the zone of the organization, and each time in an email and on paper names it.

## Alternatives

- **No answer at all, as before.** Rejected. The subject is what people know a request by, and without it every message must be opened.
- **Every answer that the reader may see.** Rejected. Salaries and medical reasons would stand in mailboxes because nobody thought of it.
- **A mark on each field.** Rejected. The order of the facts matters in an email, and a list says it.

## Consequences

- An owner whose subject template names a sensitive answer sends it by email to the people who see that answer in the product. The template can leave it out.
- The address in an email holds the number and no id, for example `/requests/REQ-1323`.
