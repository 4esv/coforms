// ADR 0025: the one theme of the interface. It starts from the neutral theme
// of Astryx and changes four things: one accent, a compact type scale, small
// radii and quieter surfaces. Colour means status and nothing else, so every
// surface is a grey. Run `pnpm theme` after a change; the built files beside
// this one are what the interface loads.

import { defineTheme } from '@astryxdesign/core/theme'
import { neutralTheme } from '@astryxdesign/theme-neutral/built'

export const colorModes = ['light', 'dark'] as const

export const coformsTheme = defineTheme({
  name: 'coforms',
  extends: neutralTheme,
  typography: { scale: { base: 14, ratio: 1.14 } },
  motion: { fast: 100, medium: 180, slow: 500, ratio: 0.75 },
  adaptations: {
    rules: [
      {
        when: { pointer: 'coarse', width: { below: 'lg' } },
        value: {
          typography: { scale: { base: 16, ratio: 1.12 } },
          tokens: {
            '--size-element-sm': '36px',
            '--size-element-md': '44px',
            '--size-element-lg': '48px',
          },
        },
      },
    ],
  },
  tokens: {
    '--color-accent': ['#1f56b5', '#3a6fd8'],
    '--color-on-accent': ['#ffffff', '#ffffff'],
    '--color-accent-muted': ['#1f56b514', '#6f9bf029'],
    '--color-text-accent': ['#1f56b5', '#8fb2f7'],
    '--color-icon-accent': ['#1f56b5', '#8fb2f7'],

    '--color-background-body': ['#f6f7f8', '#0f1113'],
    '--color-background-surface': ['#ffffff', '#16181b'],
    '--color-background-card': ['#ffffff', '#16181b'],
    '--color-background-popover': ['#ffffff', '#1d2024'],
    '--color-background-muted': ['#f2f3f5', '#1d2024'],
    '--color-text-primary': ['#15181c', '#e8eaed'],
    '--color-text-secondary': ['#565d66', '#a3aab4'],
    '--color-icon-primary': ['#2b3037', '#d5d9de'],
    '--color-icon-secondary': ['#5f6670', '#a3aab4'],
    '--color-border': ['#e3e5e9', '#2a2e33'],
    '--color-border-emphasized': ['#cfd3d9', '#3b4047'],
    '--color-border-control': ['#8a919b', '#69707a'],

    '--radius-inner': '3px',
    '--radius-element': '5px',
    '--radius-container': '6px',
    '--radius-page': '8px',

    '--shadow-low': '0 1px 2px light-dark(rgb(15 20 28 / 8%), rgb(0 0 0 / 40%))',
    '--shadow-med':
      '0 2px 8px light-dark(rgb(15 20 28 / 12%), rgb(0 0 0 / 50%)), 0 0 0 1px light-dark(rgb(15 20 28 / 8%), rgb(255 255 255 / 9%))',
    '--shadow-high':
      '0 12px 32px light-dark(rgb(15 20 28 / 18%), rgb(0 0 0 / 65%)), 0 0 0 1px light-dark(rgb(15 20 28 / 8%), rgb(255 255 255 / 10%))',
  },
  components: {
    'table-header-cell': {
      base: { color: 'var(--color-text-secondary)', fontWeight: 'var(--font-weight-medium)' },
    },
  },
})
