// Build the theme (ADR 0025): `pnpm theme`. It writes the static files that the
// interface loads, so nothing of the theme is injected at run time and the page
// policy needs no exception (server/guard.ts).
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
execFileSync(
  here('../../../node_modules/.bin/astryx'),
  ['theme', 'build', here('./coformsTheme.ts'), '-o', here('./built/coforms.css')],
  { stdio: 'inherit' }
)
// Astryx adds one style element for its popovers when none with this id is
// there. index.html holds a link with the id, so the rules come from this file.
const { slideRulesCss, SLIDE_RULES_ID } = await import(
  here('../../../node_modules/@astryxdesign/core/dist/Layer/layerSlideRules.js')
)
// The colours of code arrive the same way, from a function that only appends an
// element: it writes into this stand-in, and vite.config.ts leaves it out of the build.
let codeRules = ''
globalThis.document = {
  createElement: () => ({
    setAttribute: () => undefined,
    set textContent(text) {
      codeRules = text
    },
  }),
  head: { appendChild: () => undefined },
}
const { ensureHighlightStyles } = await import(
  here('../../../node_modules/@astryxdesign/core/dist/CodeBlock/highlightStyles.js')
)
ensureHighlightStyles()
writeFileSync(
  here('../public/assets/layers.css'),
  `/* Written by theme/build.mjs from Astryx (${SLIDE_RULES_ID}, and the colours of code). Do not edit by hand. */\n${codeRules}\n${slideRulesCss()}\n`
)
