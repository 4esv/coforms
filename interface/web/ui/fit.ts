// How wide the columns of a table are. A column is as wide as the longest value
// or heading that it shows, up to a limit; one column takes the rest. So no
// heading is ever cut, and nobody guesses a width in pixels for the data of
// another organization.

import { type ColumnWidth, pixel, proportional } from '@astryxdesign/core/Table'
import { type RefObject, useLayoutEffect, useRef, useState } from 'react'

export interface FitColumn {
  readonly key: string
  readonly label: string
  /** `pixel(n)` before its values are known, `proportional(1)` for the one that takes the rest. */
  readonly width: ColumnWidth
  /** The room that the flexible column wants before another one leaves; its `minWidth` is the least. */
  readonly wants?: number
  /** The widest that its values make it; a longer one ends in an ellipsis. */
  readonly most?: number
  readonly sort?: string
  readonly leaves?: number
}

type Widths = Readonly<Record<string, number>>
export const NO_WIDTHS: Widths = {}
const MOST = 264
const AIR = 28

/** What a heading needs to show whole, with its arrow; a longer one takes a second line. */
const headingWidth = (column: Pick<FitColumn, 'label' | 'sort'>): number =>
  Math.min(MOST, Math.ceil(column.label.length * 6.6) + 16 + (column.sort === undefined ? 0 : 22))

/** How wide a column wants to be: as a person dragged it, else as its values need. */
export function wishOf(
  column: FitColumn,
  natural: Widths = NO_WIDTHS,
  dragged = NO_WIDTHS
): number {
  const own = dragged[column.key]
  if (own !== undefined) return own
  const values = natural[column.key]
  if (column.width.type === 'pixel') {
    if (values === undefined) return Math.max(column.width.value, headingWidth(column))
    return Math.min(values, Math.max(column.most ?? MOST, headingWidth(column)))
  }
  const least = column.width.minWidth ?? 120
  const wants = Math.max(least, column.wants ?? least)
  return values === undefined ? wants : Math.max(least, Math.min(values, wants))
}

/** The columns that leave a room of so many pixels, the least important first. */
export function columnsThatLeave(
  columns: readonly FitColumn[],
  room: number,
  dragged: Widths = NO_WIDTHS,
  kept: ReadonlySet<string> = new Set(),
  natural: Widths = NO_WIDTHS
): readonly string[] {
  const width = (column: FitColumn): number => wishOf(column, natural, dragged)
  let wanted = columns.reduce((sum, column) => sum + width(column), 0)
  const gone: string[] = []
  const candidates = columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) => column.leaves !== undefined && !kept.has(column.key))
    .sort((a, b) => (b.column.leaves ?? 0) - (a.column.leaves ?? 0) || b.index - a.index)
  for (const { column } of candidates) {
    if (wanted <= room) break
    gone.push(column.key)
    wanted -= width(column)
  }
  return gone
}

/**
 * The width of each column in a room. Room that is left goes first to a column
 * that its limit cut, then a little to each, then to the flexible ones by their
 * share; room that lacks
 * comes from the flexible ones, down to the least of each.
 */
export function layout(
  columns: readonly FitColumn[],
  room: number,
  natural: Widths = NO_WIDTHS,
  dragged: Widths = NO_WIDTHS
): ReadonlyMap<string, ColumnWidth> {
  const wish = new Map(columns.map((column) => [column.key, wishOf(column, natural, dragged)]))
  let spare = room - [...wish.values()].reduce((sum, width) => sum + width, 0)
  const flexible = columns.flatMap(({ key, width }) =>
    width.type === 'pixel' || dragged[key] !== undefined
      ? []
      : [{ key, share: width.value, least: width.minWidth ?? 120 }]
  )
  for (const { key } of columns) {
    const [now, whole] = [wish.get(key) ?? 0, natural[key] ?? 0]
    if (spare <= 0 || dragged[key] !== undefined || whole <= now) continue
    const more = Math.min(spare, whole - now)
    wish.set(key, now + more)
    spare -= more
  }
  // Then every column gets some air, so the words of a short table do not crowd at one side.
  const fixed = columns.filter(
    ({ key, width }) => width.type === 'pixel' && dragged[key] === undefined
  )
  const air =
    fixed.length === 0 ? 0 : Math.min(AIR, Math.max(0, spare) / (fixed.length + flexible.length))
  for (const { key } of fixed) wish.set(key, (wish.get(key) ?? 0) + air)
  spare -= air * fixed.length
  const shares = flexible.reduce((sum, { share }) => sum + share, 0)
  const slack = flexible.reduce((sum, { key, least }) => sum + (wish.get(key) ?? 0) - least, 0)
  for (const { key, share, least } of flexible) {
    const now = wish.get(key) ?? 0
    const width =
      spare >= 0
        ? now + (spare * share) / shares
        : Math.max(least, slack <= 0 ? least : now + (spare * (now - least)) / slack)
    wish.set(key, Math.max(1, width))
  }
  return new Map(
    columns.map(({ key }) => {
      const width = wish.get(key) ?? 0
      const flex = flexible.find((entry) => entry.key === key)
      return [
        key,
        flex === undefined
          ? pixel(Math.round(width))
          : proportional(width, { minWidth: flex.least }),
      ]
    })
  )
}

/** The widths that the headings and the values of a table have when nothing holds them. */
function measure(region: HTMLElement): Record<string, number> {
  const found: Record<string, number> = {}
  const heads = [...region.querySelectorAll<HTMLElement>('thead th')]
  const held = [...region.querySelectorAll<HTMLElement>('table'), ...heads].map(
    (element) => [element, element.style.cssText] as const
  )
  for (const [element] of held) element.style.cssText = ''
  region.dataset.measure = ''
  for (const th of heads) {
    const { columnKey } = th.dataset
    if (columnKey !== undefined) found[columnKey] = Math.ceil(th.getBoundingClientRect().width) + 1
  }
  delete region.dataset.measure
  for (const [element, style] of held) element.style.cssText = style
  return found
}

/**
 * Which columns fit a table, and what their values need. It measures before the
 * browser paints. A column never becomes narrower while the page is open, so
 * the next page of a list does not move the columns.
 */
export function useFit(options: {
  readonly region: RefObject<HTMLElement | null>
  readonly columns: readonly FitColumn[]
  /** What the table shows now; another value measures again. */
  readonly rows: unknown
  readonly room: number
  readonly dragged?: Widths
  readonly kept?: ReadonlySet<string>
}): { readonly natural: Widths; readonly gone: string } {
  const { region, columns, rows, room, dragged = NO_WIDTHS, kept } = options
  const [natural, setNatural] = useState<Widths>(NO_WIDTHS)
  // A column that nobody measured yet comes for one pass, before the first paint.
  const known = columns.every((column) => natural[column.key] !== undefined)
  const gone = known ? columnsThatLeave(columns, room, dragged, kept, natural).join(' ') : ''
  const shown = columns.map((column) => column.key).join(' ')
  // biome-ignore lint/correctness/useExhaustiveDependencies: other rows and other columns are what it measures
  useLayoutEffect(() => {
    let alive = true
    const read = (): void => {
      if (!alive || region.current?.querySelector('tbody [data-row]') == null) return
      const now = measure(region.current)
      setNatural((before) => {
        const wider = Object.entries(now).filter(([key, width]) => width > (before[key] ?? 0))
        return wider.length === 0 ? before : { ...before, ...Object.fromEntries(wider) }
      })
    }
    read()
    if (document.fonts.status !== 'loaded') void document.fonts.ready.then(read)
    return () => {
      alive = false
    }
  }, [region, rows, shown])
  return { natural, gone }
}

/** How wide an element is, as it changes. */
export function useMeasuredWidth(): readonly [number, (element: HTMLElement | null) => void] {
  const [width, setWidth] = useState(() => Math.max(320, window.innerWidth - 240))
  const observer = useRef<ResizeObserver | undefined>(undefined)
  const watch = useRef((element: HTMLElement | null): void => {
    observer.current?.disconnect()
    if (element === null) return
    setWidth(element.clientWidth)
    observer.current = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.current.observe(element)
  }).current
  return [width, watch]
}
