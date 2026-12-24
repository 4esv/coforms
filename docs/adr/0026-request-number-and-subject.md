# 0026: A request has a number from the log and a subject for its reader

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | VT-7, DF-1, DF-4, FM-3, A4, I4, I8, ADR 0004, ADR 0013, ADR 0021 |

## Context

People said the first six characters of an id. Two requests could share them, they said nothing about age or order, and a list of requests to the same form showed the same words on every row.

## Decision

**One sequence for the installation.** The n-th `instance.started@1` on the log makes the request `REQ-<1000 + n>`. The number is derived state: `request_numbers` holds it, an append adds the next one while it has the turn of the log, and a rebuild folds the starts into the same rows (I4). A cleared demo keeps its rows, so no number is given twice.

**Given at the start.** A draft has a number too, so its starter can name it before it is sent. A person who can read a request learns how many were started before it. That is what a sequence says. The number leads to its request only for a person who may read it, route it or read the log, and is unknown to anybody else, because numbers can be guessed and ids cannot. Each route then authorizes the id as before (I8).

**A number stands for the id on the way in.** Every path, the `instance` query, the payload of an operation and the CLI accept it. Answers and events hold the id, which stays the key (ADR 0004). A client may not start a request with an id that looks like a number.

**The subject comes from the form.** A definition can have a `title`, text with field keys in braces, for example `Travel to {destination}`. A push refuses a key that no step has. It is a compatible addition to schema version 2, and changing it is an edit-class change, as a label is (DF-5). Without it the subject is the title of the form and the first text answer.

**The subject is for one reader.** The engine makes it from the answers that the steps of the reader show (ADR 0021), as far as the request has reached them (FM-3). A hidden answer is left out, so two people can read two subjects, and a search finds a request only by the subject that its reader sees.

## Alternatives

- **A database sequence.** Rejected. It leaves gaps after a rollback and a rebuild does not give the same numbers.
- **A number for each form.** Rejected. People would have to say the form as well, and a list across forms would show the same number twice.
- **A subject stored when the request is sent.** Rejected. It would show a hidden answer to a reader who may not see it, and it would be wrong after an edit.

## Consequences

- The server keeps the answers of the requests in memory and reads only the rows that changed (`server/requests.ts`), so a list of subjects does not read every form.
- A store that is upgraded numbers its history in the order of the log. A number that was printed from an id before the upgrade is no address any more, and the list still finds it by its text.
