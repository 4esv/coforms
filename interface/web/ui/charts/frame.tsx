// What every chart of the product has (ADR 0025): a title that names the
// quantity and its unit, the same numbers as a table, and a way to read each
// value with the pointer, the keys and a screen reader. A chart draws with the
// tokens of the theme: one accent, neutrals, and the colours of a status.

import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl'
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'
import css from './charts.module.css'

export interface ChartTable {
  readonly columns: readonly string[]
  /** One row for each mark; the first cell names it. */
  readonly rows: readonly (readonly (string | number)[])[]
}

/** A chart with its title and its numbers. The numbers are always there for a screen reader. */
export function ChartFrame(props: {
  readonly title: string
  /** The unit, the period or what a mark is. */
  readonly note?: ReactNode
  readonly table: ChartTable
  readonly children: ReactNode
  readonly name?: string
}): ReactNode {
  const [shown, setShown] = useState('chart')
  return (
    <figure className={css.frame} aria-label={props.title} data-chart={props.name}>
      <figcaption className={css.head}>
        <div>
          <h2 className={css.title}>{props.title}</h2>
          {props.note === undefined ? null : <p className={css.note}>{props.note}</p>}
        </div>
        <span className={css.views}>
          <SegmentedControl
            label={`Show “${props.title}” as`}
            size="sm"
            value={shown}
            onChange={setShown}
          >
            <SegmentedControlItem value="chart" label="Chart" />
            <SegmentedControlItem value="table" label="Table" />
          </SegmentedControl>
        </span>
      </figcaption>
      {shown === 'chart' ? props.children : null}
      <div className={shown === 'chart' ? 'sr-only' : css.numbers}>
        <table>
          <caption className="sr-only">{props.title}</caption>
          <thead>
            <tr>
              {props.table.columns.map((column) => (
                <th key={column} scope="col">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {props.table.rows.map((row) => (
              <tr key={String(row[0])}>
                {row.map((value, at) =>
                  at === 0 ? (
                    <th key={props.table.columns[at]} scope="row">
                      {value}
                    </th>
                  ) : (
                    <td key={props.table.columns[at]}>{value}</td>
                  )
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </figure>
  )
}

/** The width that a chart has, in pixels, so its text keeps its size at every width. */
export function useWidth(): readonly [RefObject<HTMLDivElement | null>, number] {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = box.current
    if (element === null) return
    const measure = (): void => setWidth(Math.floor(element.clientWidth))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return [box, width]
}

/**
 * The layer over the marks that reads them: the pointer finds the nearest one,
 * the arrow keys go from one to the next, Enter opens it. It is a slider, so a
 * screen reader says each value as it moves.
 */
export function Reader(props: {
  readonly label: string
  readonly count: number
  readonly at: number | undefined
  readonly onAt: (at: number | undefined) => void
  /** The mark nearest to a place, in the pixels of the layer. */
  readonly nearest: (x: number, y: number) => number | undefined
  /** The mark in words: "Week of 7 Dec: 12 submitted, 9 finished". */
  readonly words: (at: number) => string
  /** The mark in short lines, for the tip. */
  readonly tip: (at: number) => ReactNode
  /** Where the tip points. */
  readonly place: (at: number) => { readonly x: number; readonly y: number }
  readonly width: number
  readonly onOpen?: (at: number) => void
}): ReactNode {
  const { at, count, onAt } = props
  const focused = useRef(false)
  const move = (event: KeyboardEvent): void => {
    const from = at ?? -1
    const steps: Readonly<Record<string, number>> = {
      ArrowRight: from + 1,
      ArrowUp: from + 1,
      ArrowLeft: (at ?? count) - 1,
      ArrowDown: (at ?? count) - 1,
      Home: 0,
      End: count - 1,
    }
    if (event.key === 'Escape' && at !== undefined) {
      event.stopPropagation()
      onAt(undefined)
    } else if ((event.key === 'Enter' || event.key === ' ') && at !== undefined) {
      event.preventDefault()
      props.onOpen?.(at)
    } else {
      const next = steps[event.key]
      if (next === undefined) return
      event.preventDefault()
      onAt(Math.min(count - 1, Math.max(0, next)))
    }
  }
  const find = (event: PointerEvent<HTMLElement>): number | undefined => {
    const box = event.currentTarget.getBoundingClientRect()
    return props.nearest(event.clientX - box.left, event.clientY - box.top)
  }
  const spot = at === undefined || at >= count ? undefined : props.place(at)
  const style =
    spot === undefined
      ? undefined
      : ({
          '--tip-x': `${spot.x}px`,
          '--tip-y': `${spot.y}px`,
          '--tip-shift': `${-Math.round((spot.x / Math.max(1, props.width)) * 100)}%`,
        } as CSSProperties)
  return (
    <>
      <div
        className={css.reader}
        role="slider"
        tabIndex={0}
        aria-label={props.label}
        aria-valuemin={1}
        aria-valuemax={count}
        aria-valuenow={(at ?? 0) + 1}
        aria-valuetext={
          at === undefined || at >= count
            ? 'Press the arrow keys to read the values'
            : props.words(at)
        }
        data-opens={props.onOpen === undefined || at === undefined ? undefined : ''}
        onKeyDown={move}
        onFocus={(event) => {
          focused.current = true
          if (at === undefined && event.currentTarget.matches(':focus-visible')) onAt(count - 1)
        }}
        onBlur={() => {
          focused.current = false
          onAt(undefined)
        }}
        onPointerMove={(event) => event.pointerType !== 'touch' && onAt(find(event))}
        onPointerDown={(event) => event.pointerType === 'touch' && onAt(find(event))}
        onPointerLeave={() => !focused.current && onAt(undefined)}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          const found = props.nearest(event.clientX - box.left, event.clientY - box.top)
          if (found !== undefined) props.onOpen?.(found)
        }}
      />
      {spot === undefined || at === undefined ? null : (
        <div className={css.tip} style={style} aria-hidden="true" data-tip="">
          {props.tip(at)}
        </div>
      )}
    </>
  )
}

/** Labels at the end of lines, moved apart so that none covers another. */
export function apart(places: readonly number[], gap: number): readonly number[] {
  const order = places.map((y, at) => ({ y, at })).sort((a, b) => a.y - b.y)
  for (let i = 1; i < order.length; i += 1) {
    const [above, here] = [order[i - 1], order[i]]
    if (above === undefined || here === undefined || here.y - above.y >= gap) continue
    const middle = (above.y + here.y) / 2
    above.y = middle - gap / 2
    here.y = middle + gap / 2
  }
  // Two labels that were pushed under the last line of the chart move up together.
  const low = Math.max(0, (order.at(-1)?.y ?? 0) - Math.max(...places))
  for (const each of order) each.y -= low
  const out: number[] = []
  for (const { y, at } of order) out[at] = y
  return out
}
