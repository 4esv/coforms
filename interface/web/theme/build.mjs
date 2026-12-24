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
writeFileSync(
  here('../public/assets/layers.css'),
  `/* Written by theme/build.mjs from Astryx (${SLIDE_RULES_ID}). Do not edit by hand. */\n${slideRulesCss()}\n`
)
