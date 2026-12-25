# What CoForms does not do

The last release is 0.1.0. The demo and this guide show the code of today, which is ahead of it. Nobody runs CoForms in production yet.

## In a workflow

- **Two steps never run side by side.** [Several people can decide on one step](https://coforms.aesv.io/docs/group-decisions.md), together or in any number, but the next step starts when that one is done.
- **A person cannot name a substitute.** An owner of the form reassigns the work of somebody who is away, one request or many.
- **One installation serves one organization.**

## What you bring

- **You build the image.** No image and no package is published, so you build both from a copy of the repository.
- **Sign-in and email.** A real installation needs [Keycloak](https://coforms.aesv.io/docs/deployment.md), which can stand in front of Active Directory or Entra ID, and a mail server.
- **There is no MCP server.** An agent uses the [API or the command line](https://coforms.aesv.io/docs/agents.md).

## Reports and certificates

- There is no SOC 2 report and no accessibility report.
- A [signature](https://coforms.aesv.io/docs/forms.md#signatures) is a record of who signed what and when. It is not a digital certificate and claims no compliance with a law.
- Files are not scanned for malware.

The [scope](https://coforms.aesv.io/docs/mvp.md#6-out-of-scope) lists what is left out on purpose.
