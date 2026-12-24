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
    '--color-border-control': ['#878e98', '#69707a'],

    // The surfaces of a status: enough to see, never louder than the text on them.
    '--color-info-muted': ['#e8eefa', '#1f2c47'],
    '--color-on-info-muted': ['#1b4a9c', '#a9c4fb'],
    '--color-success-muted': ['#e4f3e8', '#1a3324'],
    '--color-on-success-muted': ['#1d6134', '#93d3a6'],
    '--color-warning-muted': ['#fbf0d3', '#3a2f14'],
    '--color-on-warning-muted': ['#6f4a00', '#ebc777'],
    '--color-error-muted': ['#fce9e8', '#42211f'],
    '--color-on-error-muted': ['#9c1f22', '#ffaaa0'],

    '--radius-inner': '3px',
    '--radius-element': '5px',
    '--radius-container': '6px',
    '--radius-page': '8px',

    '--shadow-low': '0 1px 2px light-dark(rgb(15 20 28 / 8%), rgb(0 0 0 / 40%))',
    '--shadow-med':
      '0 6px 20px light-dark(rgb(15 20 28 / 16%), rgb(0 0 0 / 55%)), 0 0 0 1px light-dark(rgb(15 20 28 / 13%), rgb(255 255 255 / 13%))',
    '--shadow-high':
      '0 12px 32px light-dark(rgb(15 20 28 / 18%), rgb(0 0 0 / 65%)), 0 0 0 1px light-dark(rgb(15 20 28 / 8%), rgb(255 255 255 / 10%))',
  },
  components: {
    badge: {
      base: { borderRadius: 'var(--radius-inner)' },
      'variant:info': {
        backgroundColor: 'var(--color-info-muted)',
        color: 'var(--color-on-info-muted)',
      },
      'variant:success': {
        backgroundColor: 'var(--color-success-muted)',
        color: 'var(--color-on-success-muted)',
      },
      'variant:warning': {
        backgroundColor: 'var(--color-warning-muted)',
        color: 'var(--color-on-warning-muted)',
      },
      'variant:error': {
        backgroundColor: 'var(--color-error-muted)',
        color: 'var(--color-on-error-muted)',
      },
    },
    // An edge and no fill: a grey fill is a control that is off, or a filter.
    button: {
      'variant:secondary': {
        backgroundColor: 'var(--color-background-surface)',
        boxShadow: 'inset 0 0 0 1px var(--color-border-emphasized)',
      },
      // Filled red stands in the question before it happens, and nowhere else.
      'variant:destructive': {
        backgroundColor: 'var(--color-error)',
        color: 'var(--color-on-error)',
      },
    },
    // A refusal at a field: its red border and small words under it, no box.
    'field-status': {
      base: {
        backgroundColor: 'transparent',
        fontSize: 'var(--text-supporting-size)',
        lineHeight: '16px',
        paddingInline: '0',
        paddingBlock: '0',
        marginBlockStart: 'var(--spacing-1)',
      },
      'type:error': { color: 'var(--color-text-error)' },
      'type:warning': { color: 'var(--color-text-warning)' },
      'type:success': { color: 'var(--color-text-success)' },
    },
    'field-status-icon': { base: { width: '14px', height: '14px' } },
    'input-status-icon': { base: { display: 'none' } },
    // A finger moves the tabs and the keyboard reaches each; no arrow floats over one.
    'tab-scroll-button': { base: { display: 'none' } },
    // A menu over a table needs an edge of its own.
    popover: { base: { boxShadow: 'var(--shadow-med)' } },
    'dropdown-menu': { base: { boxShadow: 'var(--shadow-med)' } },
    'checkbox-indicator': {
      'size:sm': { width: '16px', height: '16px' },
      'size:md': { width: '18px', height: '18px' },
    },
    'radio-indicator': {
      'size:sm': { width: '16px', height: '16px' },
      'size:md': { width: '18px', height: '18px' },
    },
    'table-header-cell': {
      base: { color: 'var(--color-text-secondary)', fontWeight: 'var(--font-weight-medium)' },
    },
  },
})
