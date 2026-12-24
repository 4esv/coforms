# 0020: A signature is a record that the engine makes and checks again

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | FM-8, FM-3, FM-4, FM-7, WF-3, WF-5, AS-3, OU-1, ID-2, A4, A8, A9, I4, I6, I8, I9, I13, ADR 0010, ADR 0014 |

## Context

Many approvals need more than a button. The person who approves signs, and a reader later asks three things: who signed, what they signed, and whether it is still what they signed. A picture of a name in a field answers none of them.

## Decision

**Control.** `signature` is a control of flow schema v2. Its field may have a `statement`, the sentence that the person signs, for example "I approve this purchase". Without one the meaning is the field's label, then the step's key. The addition is compatible, so `schemaVersion` does not change. Flow schema v1 stays as it is and refuses the control.

**What a client sends.** Only the mark: `{ "typed": "Ingrid Soto" }` or `{ "drawn": [[x, y, x, y, ...], ...] }`. The strokes are whole numbers in a box of 600 by 200, at most 64 strokes and 1,200 points in all. The reader accepts no other key and no other type, so no client can name a signer or a time, and no markup is stored or shown. The page draws the strokes as path data that it builds from the numbers, and the PDF draws them with pdfkit.

**What the engine records.** The mark travels in the values of a submit or a completion. The engine takes it out, and the event that closes the step holds a record under `signatures`: the signer (the acting principal), the time (the server's clock, not the time the client sent), the method, the mark, the statement, the step, the outcome that the person chose with it, the definition version, one digest for each covered field, and the hash. The projection keeps the records apart from the values. A text that somebody wrote into a value is therefore never a signature, and a condition cannot read one.

**What is covered.** Every field that the signer could see on the step at that moment, after the rules, with the values of the same completion. An empty field is covered as empty, so an answer added later shows. A signature that was visible is covered by its hash. Static text is covered through the definition version. Fields the signer could not see are not covered.

**The hash.** SHA-256, in lowercase hex, over the UTF-8 text of canonical JSON: object keys sorted by code unit, no white space, numbers and strings as `JSON.stringify` writes them. The digest of a field is the hash of `{"field": key, "value": value}`, without `value` for an empty one (absent, null, an empty text or an empty list). The hash of the signature is the hash of an object with every part of the record except the hash itself, plus the instance, the field and `"format": 1`. It reads engine inputs only (I6), so any reader of the log can compute it again.

**The check.** Each read computes the digests again. A signature is `valid`, or `changed`: the values, the form version or the record itself is not what was signed. The answer names the changed fields that the reader may see. If a field that the reader may not see changed, it says so without the name. The hash is left out for a reader who may not see every covered field, because a short hidden answer can be guessed from it (I8).

**Asking again.** A step that requires the signature accepts an earlier one only if it is valid and the person who completes the step made it. A send back followed by a change, a takeover, a reassignment and another member of the team therefore all need a new signature. The newest signature of a field replaces the earlier one in the read; the log keeps both (I4). An undo of the completion takes its signature away with it.

**Who cannot sign.** A person who is not signed in (ID-2). A decider of a group step, which captures no values (ADR 0017). A draft: a signature belongs to the act that sends the form, so a start or an edit of a draft that carries one is refused. Nobody can sign for another person: the actor is the session's principal, and a dry run as another person writes nothing.

## What this is not

It is evidence with an audit trail: this account sent this mark over these values at this time. It is not a certificate, it uses no key that belongs to the signer, and a person with write access to the database could rewrite a record and its hash. CoForms makes no claim that it meets a law or a regulation, such as 21 CFR Part 11, eIDAS or the ESIGN Act, and the interface makes none either. In a demo, where a visitor acts as anyone (ADR 0016), a signature proves nothing.

## Alternatives

- **Store the drawing as SVG or as a picture.** Rejected. A client's markup would have to be cleaned at every place that shows it. Numbers need no cleaning and scale on paper.
- **Store one hash only.** Rejected. It can say that something changed and not what.
- **Store a copy of the values.** Rejected. The log holds them already (I4), and a copy would have to follow every visibility rule again.
- **Sign with a key of the person (WebAuthn, X.509).** Not now. It needs enrolment and recovery. The record has a `format` number, so a stronger form can follow.
- **Carry a signature over a takeover.** Rejected. It would show a name under a decision that the person did not make.

## Consequences

- A field that a later step fills in, and that the signer saw empty, shows as changed. Show such a field only on the later step.
- A condition cannot depend on a signature. Use `required` to demand one.
