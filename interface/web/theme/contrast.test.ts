import { globSync, readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { colourOf, contrast, over, tokensOf } from '../../../tools/ui/contrast.js'

// ADR 0025, WCAG 2.2 AA (1.4.3, 1.4.11): the colours of the theme that stand on
// each other can be read, in light and in dark. It reads the built theme, which
// is what the interface loads. A new pair belongs in the table here.

const css = readFileSync(new URL('./built/coforms.css', import.meta.url), 'utf8')

const SURFACES = ['body', 'surface', 'card', 'popover', 'muted'].map(
  (name) => `--color-background-${name}`
)
const STATES = ['neutral', 'overlay-hover', 'accent-muted'].map((name) => `--color-${name}`)
const TEXT = 4.5
/** What a person must see to use a control: its edge, its icon. */
const PART = 3

const PAIRS: readonly (readonly [string, readonly string[], number])[] = [
  ['--color-text-primary', SURFACES, TEXT],
  ['--color-text-secondary', SURFACES, TEXT],
  ['--color-text-accent', SURFACES, TEXT],
  ['--color-text-error', SURFACES, TEXT],
  ['--color-text-warning', SURFACES, TEXT],
  ['--color-text-success', SURFACES, TEXT],
  ['--color-on-accent', ['--color-accent'], TEXT],
  ['--color-on-error', ['--color-error'], TEXT],
  ['--color-on-info-muted', ['--color-info-muted'], TEXT],
  ['--color-on-success-muted', ['--color-success-muted'], TEXT],
  ['--color-on-warning-muted', ['--color-warning-muted'], TEXT],
  ['--color-on-error-muted', ['--color-error-muted'], TEXT],
  // What the pointer, a selection or a grey chip puts between a text and its surface.
  ...[
    '--color-text-primary',
    '--color-text-secondary',
    '--color-text-accent',
    '--color-text-error',
  ].map((text) => [text, STATES, TEXT] as const),
  ['--color-border-control', SURFACES.slice(0, 4), PART],
  ['--color-icon-secondary', SURFACES, PART],
  // The ring of the focus, on every surface where a control stands.
  ['--color-accent', SURFACES, PART],
  // The mark of a state in a history and on a step.
  ...['success', 'warning', 'error', 'accent'].map(
    (tone) => [`--color-icon-${tone}`, SURFACES, PART] as const
  ),
]

for (const mode of ['light', 'dark'] as const) {
  test(`ADR 0025 WCAG AA every colour can be read on its surface, ${mode}`, () => {
    const tokens = tokensOf(css, mode)
    const at = (name: string) => {
      const value = tokens.get(name)
      if (value === undefined || value === '') throw new Error(`the theme has no ${name}`)
      return colourOf(value)
    }
    const body = at('--color-background-body')
    const weak = PAIRS.flatMap(([top, surfaces, least]) =>
      surfaces.flatMap((surface) => {
        // A state lies over the surface of a page or over its body; the worse one counts.
        const ratio = Math.min(
          ...[body, at('--color-background-surface')].map((under) =>
            contrast(at(top), over(at(surface), under))
          )
        )
        return ratio >= least ? [] : [`${top} on ${surface}: ${ratio.toFixed(2)}, needs ${least}`]
      })
    )
    expect(weak).toEqual([])
  })
}

test('WCAG 1.4.11 every tone of a chart can be told from the page, in light and in dark', () => {
  const charts = readFileSync(new URL('../ui/charts/charts.module.css', import.meta.url), 'utf8')
  const tones = [
    ...charts.matchAll(
      /\[data-tone="(\w+)"\] \{\s*(?:fill|background|stroke): var\((--color-[\w-]+)\)/g
    ),
  ]
  expect(tones.length).toBeGreaterThan(6)
  const weak = (['light', 'dark'] as const).flatMap((mode) => {
    const tokens = tokensOf(css, mode)
    const at = (name: string) => colourOf(tokens.get(name) ?? '')
    return tones.flatMap(([, tone, token = '']) => {
      const ratio = contrast(at(token), at('--color-background-surface'))
      // "quiet" is the rest of a bar, which the parts that count stand out from.
      return tone === 'quiet' || ratio >= PART ? [] : [`${tone}, ${mode}: ${ratio.toFixed(2)}`]
    })
  })
  expect(weak).toEqual([])
})

test('ADR 0025 WCAG 1.4.11 no style makes the edge of a control weaker than the theme does', () => {
  const root = new URL('../', import.meta.url).pathname
  const weaker = globSync('**/*.css', { cwd: root })
    .filter((file) => !file.includes('built'))
    .filter((file) => /--color-border-control\s*:/.test(readFileSync(root + file, 'utf8')))
  expect(weaker).toEqual([])
})

test('the contrast of black on white is 21, and an alpha counts', () => {
  expect(contrast(colourOf('#000'), colourOf('#fff'))).toBeCloseTo(21)
  expect(contrast(colourOf('#767676'), colourOf('#ffffff'))).toBeCloseTo(4.54, 2)
  expect(contrast(colourOf('#00000080'), colourOf('#ffffff'))).toBeCloseTo(4, 1)
})
