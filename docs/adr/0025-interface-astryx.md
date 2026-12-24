# 0025: The interface is React on Astryx, with a build step

| Field | Value |
|---|---|
| Status | Accepted |
| Date | 2026-12-24 |
| Refs | A9, I8, I11, I12, DX-4, RT-3, RT-4, MVP.md 9.1; replaces ADR 0009 |

## Context

ADR 0009 chose plain TypeScript and DOM without a framework, because the first interface was one form: a sequence of API calls with little state. The product is now a workspace: dense tables with filters and bulk actions, a request beside its approvals and its history, a form builder, administration and reports. Hand-made controls did not reach the quality that these need. Menus, date fields, tables, focus handling, density and dark mode were each written once more and each had gaps, and the result did not look like a product that an organization trusts with its approvals.

## Decision

The interface in `interface/web` is React 19 and TypeScript on Astryx, a component library under the MIT license. Vite, which the repository already pins, builds it into `interface/dist`, one file for each screen. The server serves the build. One theme (`interface/web/theme/coformsTheme.ts`) extends the neutral theme of Astryx.

What does not move:

- The engine decides (A9). The interface is a client of the public API through the generated client (I12, `tools/public-api-rule.mjs`), and works out no permission.
- Drafts are local first and sealed (I11, RT-3, RT-4). The pure modules for that, for the form model and for the realtime ladder are reused as they are.
- The page policy allows no inline script and no other host (`server/guard.ts`). Astryx ships static style sheets. The theme is built ahead, and the few rules that Astryx would add at run time are a file of the build (`interface/web/theme/build.mjs`), so the policy has no exception. The fonts come from the package and are served by the product.

Astryx is a beta. Its packages, StyleX and React are pinned to exact versions, and nothing else is added for the interface: icons that Astryx does not name are paths in `ui/icons.tsx`. Screens use the components through `interface/web/ui`, which holds the patterns of the product, so a change of the library is met in one place. An upgrade is a change of its own: raise the pins together, run `pnpm theme`, `make typecheck` and `make browser`, and compare the pictures of the example page `/dev/patterns`.

## Alternatives

- **Stay with plain DOM.** Rejected. Every control that people expect of such a product would be written and kept accessible here.
- **Another library, such as Radix with own styles.** Rejected. It gives behaviour without the tables, the density and the themes, which are most of the work.
- **Render on the server.** Rejected. Local drafts, the offline shell and the browser edition need the interface in the browser, and a second place that renders would have to be kept in step.

## Consequences

- Easier: a screen is composed from patterns that already have their loading, empty, error, keyboard, phone and dark forms.
- Harder: `pnpm build` is needed before the server has an interface. Without it the server says which command to run. `pnpm dev:web` serves the sources with fast reload against a running server.
- Harder: the library is a beta, so an upgrade may need work. The pins mean that this happens only when somebody chooses it.
- The page loads about 600 KB of compressed script and style once; the names of the files hold their hash and a browser keeps them.
- Until the rebuild is complete, the interface of ADR 0009 answers under `/classic/`. It goes with the last screen that replaces it.
