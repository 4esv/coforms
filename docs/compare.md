# Compare with Frevvo and Dynamic Forms

<!-- description: CoForms beside Frevvo and Dynamic Forms by Next Gen Web Solutions: license, hosting, price, sign-in, accessibility, security, API and what each has that the others do not, with sources and the day they were read. -->

Frevvo, which [became part of onPhase in March 2022](https://onphase.com/frevvo), and Dynamic Forms by Next Gen Web Solutions do the same kind of work as CoForms. The sources are the pages of the vendors and one guide of a university, read on December 24, 2026. Products change, so open the source before you decide. "Not found" means that the pages listed here do not mention it.

| | CoForms | Frevvo (onPhase) | Dynamic Forms |
|---|---|---|---|
| License | Open source, MIT | No open license found [1] | No open license found [2] |
| Where it runs | On your server | The documentation has a cloud part and an on-premises part [3] | The vendor will "fully host the platform" [2] |
| Price | No license fee. You pay for the server and the time to run it | A "custom quote", by number of submissions, with "unlimited forms and unlimited users" [1] | "One low annual fee", without the amount [2] |
| A trial | A [demo](https://coforms.aesv.io/demo/) without an account | A demo on request [1] | "A live product demo" on request [2] |
| Sign-in | Keycloak, which can stand in front of Active Directory or Entra ID | SAML and LDAP among others [6] | With "their existing campus account" [2] |
| Accessibility | No report | Frevvo "follows the WCAG AA standard" [7] | A link to a statement of Nelnet, the parent company [2] |
| Security | No report | "SOC 1 Type II, SOC 2 Type II, HIPAA, and NACHA compliant" [1] | An "annual SAS-70 Type II audit" [2] |
| Support | An issue tracker | A resource center and a demo request [1] | "We manage all customer support calls" [2] |
| API | Everything that the interface does, in one [OpenAPI document](api.md) | "Our open API integrates with ERPs, CRMs, and other platforms" [1] | Not found [2] |
| History | Every change, with who made it and the state before and after | A "time-stamped audit trail" [1] | An audit trail, in the words of a customer [2] |
| A form as a file | JSON or TypeScript | A project downloads as a file and uploads to another server [8] | Not found [2] |
| Tests of the route | [In the terminal and in a pull request](test-a-flow.md) | Not found [1] [3] | Not found [2] |

## Where they are ahead

- **Reports for a purchase.** Both name audits of their security. CoForms has none, and nobody runs it in production yet.
- **Signatures.** onPhase says that its signatures are "legally binding and 21 CFR Part 11 compliant" [1]. A [signature](forms.md#signatures) in CoForms is a record of who signed what and when, and claims no compliance.
- **Ready connections.** onPhase connects to SharePoint, Google Drive and SQL databases [1], and Dynamic Forms to the student information system [2]. CoForms has [webhooks, chat messages, HTTP and SQL](connectors.md), and you set up anything else with those.
- **Several approvals at once.** Dynamic Forms can notify all signers at the same time [4]. Frevvo has no parallel step of its own, and its documentation shows ways around that [9]. In CoForms [several people can decide on one step](group-decisions.md), but two steps never run side by side.
- **A substitute.** Dynamic Forms allows "up to three proxies per user" [5]. With onPhase "admins can reassign work in bulk when someone is out" [1]. In CoForms an owner of the form reassigns the work, one request or many.
- **Help.** You run CoForms yourself. There is nobody to call.

## Where CoForms is ahead

- You can read the code, run it on your own server and change it, with no license to buy. Group decisions, the audit log and undo have no paid tier.
- [Tests](test-a-flow.md) of a form run in a pull request and say who has to get a request.
- You can try all of it now, without an account.

## Sources

1. [onPhase, Forms and workflow automation](https://www.onphase.com/forms-workflow-automation). No date on the page.
2. [Next Gen Web Solutions, Dynamic Forms](https://nextgenwebsolutions.com/solutions/dynamic-forms/). Changed on September 18, 2026.
3. [Frevvo documentation](https://frevvo-docs.atlassian.net/wiki/spaces/frevvoDocs/overview). No date on the page.
4. [Eastern Michigan University, a guide to Dynamic Forms with several participants](https://www.emich.edu/it/getting-help/training/banner-ecosystem/administrative-systems/dynamic-forms/df-multiple-guide.php). No date on the page.
5. [Dynamic Forms, notes for Release 11](https://dynamicforms.ngwebsolutions.com/images/logos/Release11e.pdf). No date in the document.
6. [Frevvo documentation, Security managers](https://frevvo-docs.atlassian.net/wiki/spaces/frevvo111/pages/1161971557/Security+Managers), version 11.1.
7. [Frevvo documentation, Accessibility](https://frevvo-docs.atlassian.net/wiki/spaces/frevvo111/pages/1161966531/Accessibility+and+frevvo), version 11.1, June 8, 2023.
8. [Frevvo documentation, Projects](https://frevvo-docs.atlassian.net/wiki/spaces/frevvo111/pages/1161954878/Projects), version 11.1, June 8, 2023.
9. [Frevvo documentation, Workflow design patterns](https://frevvo-docs.atlassian.net/wiki/spaces/frevvo110/pages/1069254907/Workflow+Design+Patterns), version 11.0.

If a line here is wrong or out of date, [open an issue](https://github.com/4esv/coforms/issues) with the source and it gets corrected.
