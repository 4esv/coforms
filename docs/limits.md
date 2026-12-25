# What CoForms does not do

<!-- description: What to know before you choose CoForms: the state of the release, what an approval route cannot do, what you have to bring for a real installation, and the reports and certificates that do not exist. -->

The last release is 0.1.0. The demo and this guide show the code of today, which is ahead of it. Nobody runs CoForms in production yet.

## In a workflow

- **Two branches with steps of their own never run side by side.** [Several offices can decide on one step at the same time](group-decisions.md#several-offices-at-the-same-time), but the next step starts when that one is done.
- **A stand-in covers a person, not a role.** Somebody who is away [names a stand-in](away.md) for some days. The stand-in decides what waits for that person by name, and never signs as them.
- **One installation serves one organization.**

## What you bring

- **You build the image.** No image and no package is published, so you build both from a copy of the repository.
- **Sign-in and email.** A real installation needs [Keycloak](deployment.md), which can stand in front of Active Directory or Entra ID, and a mail server.
- **A key for each assistant.** An [AI assistant](mcp.md) connects with a key that a person makes. An assistant on a web page that asks you to sign in with OAuth cannot connect yet.

## Reports and certificates

- There is no SOC 2 report and no accessibility report.
- A [signature](forms.md#signatures) is a record of who signed what and when. It is not a digital certificate and claims no compliance with a law.
- Files are not scanned for malware.

The [scope](../MVP.md#6-out-of-scope) lists what is left out on purpose.
