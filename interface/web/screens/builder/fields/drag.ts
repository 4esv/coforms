// Moving with the mouse: a control from the palette, a field or a section. The
// rows say what they are (`data-slot`), and the nearest gap between two of them
// is where it goes. The keys and the menus do the same without a drag.

import { type DragEvent, useRef, useState } from 'react'
import type { BuilderControl } from '../../../../app/builder/model.js'
import type { Spot } from './commands.js'

export type Dragged =
  | { readonly kind: 'control'; readonly control: BuilderControl }
  | { readonly kind: 'fields'; readonly keys: readonly string[] }
  | { readonly kind: 'section'; readonly key: string }

// The browser hides the data of a drag until the drop, so it is kept here too.
let dragged: Dragged | undefined

export function startDrag(event: DragEvent, what: Dragged, label: string): void {
  dragged = what
  event.dataTransfer.effectAllowed = what.kind === 'control' ? 'copy' : 'move'
  event.dataTransfer.setData('text/plain', label)
  event.stopPropagation()
}

export const endDrag = (): void => {
  dragged = undefined
}

/** One gap between two rows, and the line that shows it. */
export interface Gap {
  readonly spot: Spot
  readonly y: number
}

interface Slot {
  readonly kind: 'section' | 'field'
  readonly key: string
  readonly section: string
  readonly top: number
  readonly bottom: number
}

/** The gap that a height is nearest to. Pure, so a test needs no browser. */
export function gapAt(slots: readonly Slot[], y: number, sections: boolean): Gap | undefined {
  if (sections) {
    const heads = slots.filter((slot) => slot.kind === 'section')
    const next = heads.find((slot) => (slot.top + slot.bottom) / 2 > y)
    const end = slots.at(-1)
    if (next === undefined) return end && { spot: { section: '' }, y: end.bottom }
    return { spot: { section: '', before: next.key }, y: next.top }
  }
  const before = slots.findLastIndex((slot) => (slot.top + slot.bottom) / 2 <= y)
  const [first] = slots
  if (first === undefined) return undefined
  const previous = slots[before]
  if (previous === undefined) {
    return {
      spot: { section: first.section, before: first.kind === 'field' ? first.key : undefined },
      y: first.kind === 'field' ? first.top : first.bottom,
    }
  }
  const next = slots[before + 1]
  return {
    spot: {
      section: previous.section,
      before: next?.kind === 'field' && next.section === previous.section ? next.key : undefined,
    },
    y: previous.bottom,
  }
}

function slotsOf(root: HTMLElement): readonly Slot[] {
  return [...root.querySelectorAll<HTMLElement>('[data-slot]')].map((row) => {
    const box = row.getBoundingClientRect()
    return {
      kind: row.dataset.slot === 'section' ? 'section' : 'field',
      key: row.dataset.key ?? '',
      section: row.dataset.section ?? '',
      top: box.top,
      bottom: box.bottom,
    }
  })
}

export interface DropHandlers {
  readonly onDragOver: (event: DragEvent<HTMLElement>) => void
  readonly onDragLeave: (event: DragEvent<HTMLElement>) => void
  readonly onDrop: (event: DragEvent<HTMLElement>) => void
}

/** Make a region take what is dragged. `line` is where it would go, from the top of the region. */
export function useDrop(
  take: (what: Dragged, spot: Spot) => void,
  enabled: boolean
): { readonly line: number | undefined; readonly handlers: DropHandlers | object } {
  const [line, setLine] = useState<number | undefined>(undefined)
  const gap = useRef<Gap | undefined>(undefined)
  if (!enabled) return { line: undefined, handlers: {} }
  const clear = (): void => {
    gap.current = undefined
    setLine(undefined)
  }
  return {
    line,
    handlers: {
      onDragOver: (event: DragEvent<HTMLElement>) => {
        if (dragged === undefined) return
        event.preventDefault()
        event.dataTransfer.dropEffect = dragged.kind === 'control' ? 'copy' : 'move'
        const root = event.currentTarget
        gap.current = gapAt(slotsOf(root), event.clientY, dragged.kind === 'section') ?? {
          spot: { section: '' },
          y: root.getBoundingClientRect().top + 8,
        }
        setLine(gap.current.y - root.getBoundingClientRect().top + root.scrollTop)
      },
      onDragLeave: (event: DragEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) clear()
      },
      onDrop: (event: DragEvent<HTMLElement>) => {
        event.preventDefault()
        const what = dragged
        const spot = gap.current?.spot
        clear()
        endDrag()
        if (what !== undefined && spot !== undefined) take(what, spot)
      },
    },
  }
}
