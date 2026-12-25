# 0032: A form says what its steps and outcomes are called

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | DF-1, DF-4, DF-5, FM-1, WF-2, SE-2, I9, ADR 0018, ADR 0026 |

## Context

A step and an outcome had a key and nothing else. Every page made words of the key, so people read "Ciso approval" and "Dept chair".

Changing the key was no way out: the log, the grants and the transitions name it.

## Decision

**Labels are optional texts beside the keys**, compatible additions to schema version 2: `label` of a step, a section and a field, `outcomeLabels` of a step by outcome, `help` of a field, `description` and `category` of the form.

**The key stays the name.** Events, scopes, rules, transitions and the API name a step and an outcome by key. A label is for a person to read and never comes back from one.

**A key in words is the fallback.** `keyWords` in `engine/labels.ts` is the one place that makes them, for the mail and the PDF. A read answers the label only when the form has one, so a client can tell the two apart.

**A label is an edit** (DF-5). It changes no route and no right, so `flow.edit` is enough, and the diff names it on its own path. An outcome label that names no outcome of the step is refused at the push.

**The content hash does not depend on the order of the labels** (DF-2). The canonical file has them in the order of the outcomes, because PostgreSQL returns the keys of `jsonb` in an order of its own.

**One language.** A form has the words that its author wrote. Translations need a language for each person and each text, and nobody has asked for them.

## Consequences

- An instance keeps the version it was sent on, with the labels of that version. A better label reaches the requests that start after the next publication.
- The description and the category come from the newest published version, and from the draft before the first one.
- An older reader of the file ignores the new keys; one that validates with an older `v2.json` refuses them.
