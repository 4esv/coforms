// How often each length of time happened: one column for each step of time, and
// the median as a line. A column opens the requests that it counts.

import { type ReactNode, useState } from 'react'
import { countScale } from '../../../app/performance.js'
import css from './charts.module.css'
import { Reader, useWidth } from './frame.js'

export interface Column {
  /** The left edge, on the axis: "2 d". */
  readonly edge: string
  /** The whole column: "2 d to 4 d". */
  readonly name: string
  readonly count: number
}

const HEIGHT = 224
const TOP = 26
const BOTTOM = 26
const START = 30
const END = 28

export function Histogram(props: {
  readonly label: string
  readonly columns: readonly Column[]
  /** The right edge of the last column. */
  readonly lastEdge: string
  /** What is counted: "request". */
  readonly unit: string
  /** The median, as a place from 0 to 1 on the axis. */
  readonly mark?: { readonly at: number; readonly label: string }
  readonly onOpen?: (index: number) => void
}): ReactNode {
  const { columns, mark } = props
  const [box, width] = useWidth()
  const [at, setAt] = useState<number | undefined>(undefined)
  const scale = countScale(Math.max(0, ...columns.map((column) => column.count)))
  const top = scale.at(-1) ?? 1
  const inner = Math.max(1, width - START - END)
  const wide = inner / Math.max(1, columns.length)
  const y = (value: number): number => TOP + (1 - value / top) * (HEIGHT - TOP - BOTTOM)
  const every = Math.max(1, Math.ceil(44 / wide))
  const markX = mark === undefined ? 0 : START + mark.at * inner
  const units = (count: number): string => `${count} ${props.unit}${count === 1 ? '' : 's'}`
  return (
    <div className={css.plot} ref={box} style={{ blockSize: HEIGHT }}>
      {width === 0 ? null : (
        <>
          <svg width={width} height={HEIGHT} aria-hidden="true">
            {scale.map((count) => (
              <g key={count}>
                <line
                  className={count === 0 ? css.base : css.grid}
                  x1={START}
                  x2={START + inner}
                  y1={y(count)}
                  y2={y(count)}
                />
                <text className={css.tick} x={START - 8} y={y(count)} dy="0.32em" textAnchor="end">
                  {count}
                </text>
              </g>
            ))}
            {columns.map((column, index) => {
              const height = HEIGHT - BOTTOM - y(column.count)
              return (
                <g key={column.edge}>
                  {column.count === 0 ? null : (
                    <path
                      className={css.column}
                      data-on={at === index ? '' : undefined}
                      d={topRound(START + index * wide + 1, y(column.count), wide - 2, height, 3)}
                    />
                  )}
                  {index % every === 0 ? (
                    <text
                      className={css.tick}
                      x={START + index * wide}
                      y={HEIGHT - 6}
                      textAnchor={index === 0 ? 'start' : 'middle'}
                    >
                      {column.edge}
                    </text>
                  ) : null}
                </g>
              )
            })}
            {columns.length % every === 0 ? (
              <text className={css.tick} x={START + inner} y={HEIGHT - 6} textAnchor="middle">
                {props.lastEdge}
              </text>
            ) : null}
            {mark === undefined ? null : (
              <g className={css.mark}>
                <line x1={markX} x2={markX} y1={TOP - 6} y2={HEIGHT - BOTTOM} />
                <text
                  x={markX + (mark.at > 0.6 ? -6 : 6)}
                  y={TOP - 12}
                  dy="0.32em"
                  textAnchor={mark.at > 0.6 ? 'end' : 'start'}
                >
                  {mark.label}
                </text>
              </g>
            )}
          </svg>
          <Reader
            label={props.label}
            count={columns.length}
            at={at}
            onAt={setAt}
            width={width}
            nearest={(px) =>
              Math.min(columns.length - 1, Math.max(0, Math.floor((px - START) / wide)))
            }
            words={(index) => `${columns[index]?.name}: ${units(columns[index]?.count ?? 0)}`}
            place={(index) => ({
              x: START + (index + 0.5) * wide,
              y: y(columns[index]?.count ?? 0),
            })}
            tip={(index) => (
              <>
                <strong>{columns[index]?.name}</strong>
                <span className={css.tipRow}>{units(columns[index]?.count ?? 0)}</span>
              </>
            )}
            {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
          />
        </>
      )}
    </div>
  )
}

/** A bar that stands on the base line: round at its end, square where it starts. */
function topRound(x: number, y: number, width: number, height: number, radius: number): string {
  const r = Math.min(radius, width / 2, height)
  return `M${x} ${y + height}v${-(height - r)}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}v${height - r}z`
}
