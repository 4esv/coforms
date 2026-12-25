# Page objects

One object for each screen of the interface (ADR 0025). A suite says what a person does and reads; only this folder knows the markup: roles, labels and the `data-` attributes that `interface/web/PATTERNS.md` lists. When a screen changes, its object changes and no suite does.

| File | Holds |
|---|---|
| `parts.ts` | What every screen has: a dialog, a toast, a menu, the account, the errors of a page |
| `request.ts` | One request: `requestScreen(page, origin)` |
| `requests.ts` | The list of requests: `requestsScreen(page, origin)` |
| `inbox.ts` | The inbox: `inboxScreen(page, origin)`, with the request beside the list |
| `people.ts` | `peopleScreen`, `groupsScreen`, `accessScreen` |
| `agents.ts` | The agents of a person, and what one prepared on a request: `agentsScreen(page, origin)`, `preparedCard(page)` |
| `sign-in.ts` | The people of a demo to choose from: `signInScreen(page, origin)` |
| `new-request.ts` | A form that somebody fills in, and its review: `newRequestScreen(page, origin)` |
| `builder.ts` | The form builder: `builderScreen(page, origin)` |
| `audit.ts` | `auditScreen` and `reportScreen` |
| `wcag.ts` | What a person needs who does not see the page or does not use a pointer: names, roles, headings, focus order, contrast |
| `contrast.ts` | The contrast of two colours and of the tokens of the theme, without a browser |
| `smoke.mjs` | The smoke run: every address in light, dark and on a phone |

The suites that use them: `integration/web-*.test.ts` against a real server (`web-journey-*.test.ts` follow a request through the hands of several people), and `stories/**/web.test.ts`, the golden paths in a browser (`make browser`). Both need the build: `pnpm build:web`.
