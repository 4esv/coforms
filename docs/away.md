# When somebody is away

<!-- description: Name a stand-in in CoForms for the days that you are away: what the stand-in can do and what they cannot, how the history names both people, what the emails say, and what happens when you come back early. -->

A step that goes to one person waits when that person is on leave. So name a stand-in for the time that you are away. The stand-in decides in your place and in their own name, and the history says who decided and for whom.

## Name a stand-in

Open **Preferences**, **When you are away**, and press **Name a stand-in**:

| You choose | It means |
|---|---|
| First day away, last day away | Both days belong to it. A day begins and ends in the time zone of the organization, which the page names. When the first day is today, it begins at once. |
| Who stands in | One person with an account. |
| Which forms | Every form, or only some. |
| Note | What the person has to know. Only the two of you and the administrators read it. |

You can name several people when no form has two of them on the same day. One absence has at most 90 days, unless the [installation](deployment.md) sets another number.

While it runs, a quiet line on every page says so, with **End now**. Until it begins you can change everything or remove it. Afterwards you can change the last day, the person, the forms and the note.

## What the stand-in can do

The requests that wait for you **by name** are also in the inbox of your stand-in, marked "for" and your name. That is a request that

- you claimed, or
- goes to you alone: the step names you, a field of the form names you, or you are the manager of the requester, or
- waits for your decision in a [group](group-decisions.md).

The stand-in opens it as you would see it on this step, and has the outcomes that you could choose.

A request that a team can claim stays with the team. The others are there, and none of them waits for you.

The stand-in has nothing else of yours:

- not your other requests, your drafts, your forms or your rights
- not a request that the stand-in submitted. Nobody decides for you on that one. When it can wait for nobody else, the owner of the form gets an email
- not your signature. When the step asks for one, the stand-in signs with their own name
- not what you do for somebody else. If you stand in for a third person, that does not pass on
- not a reassign, a release or a takeover of your task

An [agent](agents.md) of the stand-in can prepare such a decision, as it can for the requests of the stand-in, and only while the time runs. Your own agent gets nothing new because you are away.

In a group each person counts once. When your stand-in is in the same group, they decide for themselves only, and yours waits for you.

On a step with [several parts](group-decisions.md#several-offices-at-the-same-time) this holds for each part. A stand-in who belongs to finance decides there for themselves, and for you in legal. The page says at each part for whom it is, and one email names your parts and another one theirs.

## What the others see

Whoever may read a request sees beside your name until when you are away and who stands in. In the history, in the PDF and in the audit log a decision reads "Dana Lin approved this for Ruth Okafor", and names the part of the step when it has parts. The note is not there.

A person who decided for you can still read that request afterwards, as anybody can who decided on it.

## What the emails say

- An assignment and a reminder go to both of you, and the one of the stand-in says for whom it is.
- When the time begins, the stand-in gets one email with the requests that wait.
- When it is over, you get one with what was decided for you.

**Preferences**, **Notifications**, **Absences** turns the last two off.

## Come back early

Press **End now** in the line at the top of the page, or in **When you are away**. The right of the stand-in ends in that moment, also on a page that they have open. What they decided stays. A request that they claimed for you is yours, because the claim was in your name.

## For an administrator

A person who holds `org.grants` does the same for anybody, on the page of that person under **People**, **Name a stand-in**. It needs a reason, which the audit log keeps.

When the stand-in is deactivated, the time stays and nobody stands in. The person who is away and the administrators get an email, and the page asks for another person.

## From a terminal

```sh
coforms away set --from 2026-07-01 --until 2026-07-14 --stand-in "Dana Lin"
coforms away show
coforms away end
```

`--form` limits it to one form and can stand several times. `--person` with `--reason` is for an administrator. See the [CLI](cli.md#when-you-are-away). A [dry run](builder.md#preview-and-test) with a later clock shows who is away then and who stands in.

Why it works this way is in [ADR 0038](adr/0038-a-stand-in.md).
