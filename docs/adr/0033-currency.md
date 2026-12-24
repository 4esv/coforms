# 0033: The form says the currency, and the answer stays a number

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | FM-1, DF-1, DF-5, FM-5, I6, ADR 0032 |

## Context

A `money` field held a number. A page showed `12500` with no currency, or guessed one from the language of the reader.

## Decision

**`currency` is a setting of a `money` field**: a code of ISO 4217, such as `USD`. The value on the log stays the number, so a rule compares it as before, an older request reads as before, and the setting is a compatible addition to schema version 2. A `repeating` field takes it too, for the prices and the values in its rows. No other control does, and an unknown code is refused at the push.

**Changing it is structural** (DF-5). The same number means something else afterwards, so it needs `flow.build`. A request keeps the currency of the version that it was sent on.

**One currency for each field.** A person who may choose the currency gets a `select` field beside the amount. CoForms converts nothing: a rate and its day are a business decision, and a connector can read one.

## Consequences

- A field without a currency shows a plain number. No reader guesses.
- The PDF writes `USD 12,500.00`, because its fonts have few symbols and a `$` is the sign of many currencies.
