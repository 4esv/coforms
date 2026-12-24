// The marks of the controls: one stroke on a grid of 20, as ui/icons.tsx draws.

import { type ComponentType, createElement, type SVGProps } from 'react'
import type { BuilderControl } from '../../../../app/builder/model.js'

type Glyph = ComponentType<SVGProps<SVGSVGElement>>

const glyph = (d: string): Glyph =>
  function ControlGlyph(props) {
    return createElement(
      'svg',
      {
        viewBox: '0 0 20 20',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        ...props,
      },
      createElement('path', { d })
    )
  }

export const CONTROL_ICONS: Readonly<Record<BuilderControl, Glyph>> = {
  text: glyph('M4 6V4.5h12V6M10 4.5v11M7.8 15.5h4.4'),
  'long-text': glyph('M3.5 5h13M3.5 8.3h13M3.5 11.7h13M3.5 15h7.5'),
  email: glyph('M3 5h14v10H3zM3 5.8l7 5.2 7-5.2'),
  phone: glyph(
    'M4.2 3.8h3l1.3 3.6-1.8 1.4a9 9 0 0 0 4.5 4.5l1.4-1.8 3.6 1.3v3c0 .6-.5 1-1 1A12 12 0 0 1 3.2 4.8c0-.5.4-1 1-1z'
  ),
  number: glyph('M8 3.8 6.5 16.2M13.5 3.8 12 16.2M4 7.8h12.3M3.7 12.2H16'),
  money: glyph('M2.8 5.5h14.4v9H2.8zM10 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5.3 10h.01M14.7 10h.01'),
  date: glyph('M3.5 5h13v11.5h-13zM3.5 8.5h13M7 3.2V6M13 3.2V6'),
  select: glyph('M3 6h14v8H3zM11.5 9l1.7 1.8L14.9 9'),
  'multi-select': glyph('M3.5 5.2 5 6.7l2.3-2.6M10 5.5h6.5M3.5 12.7 5 14.2l2.3-2.6M10 13h6.5'),
  radio: glyph(
    'M10 16.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM10 11.8a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z'
  ),
  'yes-no': glyph(
    'M6.5 6h7a4 4 0 0 1 0 8h-7a4 4 0 0 1 0-8zM13.5 11.7a1.7 1.7 0 1 0 0-3.4 1.7 1.7 0 0 0 0 3.4z'
  ),
  checkbox: glyph('M4 4h12v12H4zM7 10.2l2.1 2.1L13.2 8'),
  user: glyph('M10 9.8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM4 16.5c0-2.7 2.7-4.2 6-4.2s6 1.5 6 4.2'),
  file: glyph('M5.5 2.8h6L15 6.3v10.9H5.5zM11.5 2.8v3.5H15'),
  signature: glyph(
    'M3 13.5c2.5-1 4.5-8 6-8s-1.8 7.3-.3 7.3 1.6-2.8 2.8-2.8.4 2.2 1.6 2.2S15 11 17 11M3 16.5h14'
  ),
  repeating: glyph('M3.5 4h13v4h-13zM3.5 12h13v4h-13z'),
  static: glyph('M10 16.5a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM10 9.3v4M10 6.7h.01'),
}

export const SectionIcon = glyph('M3.5 4.5h13M3.5 8h13v8h-13z')
export const GripIcon = glyph('M7.5 5h.01M12.5 5h.01M7.5 10h.01M12.5 10h.01M7.5 15h.01M12.5 15h.01')
export const RedoIcon = glyph('M13.2 4.5 16.5 7.8l-3.3 3.3M16.5 7.8H7.8a4 4 0 0 0 0 8h3.7')
