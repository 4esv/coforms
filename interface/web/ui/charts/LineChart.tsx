// One or two counts over time. Each line has its name at its end, so there is
// no legend; the crosshair reads both at once.

import { type ReactNode, useState } from 'react'
import { countScale } from '../../../app/performance.js'
import css from './charts.module.css'
import { apart, Reader, useWidth } from './frame.js'

export interface Line {
  readonly label: string
  readonly values: readonly number[]
  /** The one that the chart is about; the others are neutral. */
  readonly strong?: boolean
}

const HEIGHT = 224
const TOP = 12
const BOTTOM = 26
const START = 30
const END = 78

export function LineChart(props: {
  /** What the lines are, for a screen reader. */
  readonly label: string
  /** The name of each place on the axis, short. */
  readonly ticks: readonly string[]
  /** The name of each place in full, for the tip. */
  readonly names: readonly string[]
  readonly lines: readonly Line[]
  /** The last place holds only a part of its time, so its line is dashed. */
  readonly lastIsPart?: boolean
}): ReactNode {
  const { ticks, lines } = props
  const [box, width] = useWidth()
  const [at, setAt] = useState<number | undefined>(undefined)
  const scale = countScale(Math.max(0, ...lines.flatMap((line) => line.values)))
  const top = scale.at(-1) ?? 1
  const inner = Math.max(1, width - START - END)
  const x = (index: number): number =>
    START + (ticks.length < 2 ? inner / 2 : (index / (ticks.length - 1)) * inner)
  const y = (value: number): number => TOP + (1 - value / top) * (HEIGHT - TOP - BOTTOM)
  const every = Math.max(1, Math.ceil(ticks.length / Math.max(2, Math.floor(inner / 76))))
  const last = ticks.length - 1
  const ends = apart(
    lines.map((line) => y(line.values[last] ?? 0)),
    16
  )
  const path = (values: readonly number[], from: number, to: number): string =>
    values
      .slice(from, to + 1)
      .map((value, i) => `${i === 0 ? 'M' : 'L'}${x(from + i).toFixed(1)} ${y(value).toFixed(1)}`)
      .join('')
  const whole = props.lastIsPart === true && last > 0 ? last - 1 : last
  // The accent is drawn last, so it lies on top.
  const order = [...lines.keys()].sort(
    (a, b) => Number(lines[a]?.strong === true) - Number(lines[b]?.strong === true)
  )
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
            {ticks.map((tick, index) =>
              index % every === 0 && (index === 0 || x(last) - x(index) > 30 || index === last) ? (
                <text
                  // biome-ignore lint/suspicious/noArrayIndexKey: the place on the axis is the identity
                  key={index}
                  className={css.tick}
                  x={x(index)}
                  y={HEIGHT - 6}
                  textAnchor={index === 0 ? 'start' : 'middle'}
                >
                  {tick}
                </text>
              ) : null
            )}
            {at === undefined ? null : (
              <line className={css.cross} x1={x(at)} x2={x(at)} y1={TOP} y2={HEIGHT - BOTTOM} />
            )}
            {order.map((index) => {
              const line = lines[index]
              if (line === undefined) return null
              const tone = line.strong === true ? 'accent' : 'neutral'
              return (
                <g key={line.label} data-tone={tone} className={css.line}>
                  <path d={path(line.values, 0, whole)} />
                  {whole === last ? null : (
                    <path d={path(line.values, whole, last)} strokeDasharray="3 4" />
                  )}
                  <circle cx={x(last)} cy={y(line.values[last] ?? 0)} r={3} />
                  {at === undefined || at === last ? null : (
                    <circle cx={x(at)} cy={y(line.values[at] ?? 0)} r={4} />
                  )}
                  <text className={css.endLabel} x={x(last) + 10} y={ends[index]} dy="0.32em">
                    {line.label}
                  </text>
                </g>
              )
            })}
          </svg>
          <Reader
            label={props.label}
            count={ticks.length}
            at={at}
            onAt={setAt}
            width={width}
            nearest={(px) =>
              Math.min(last, Math.max(0, Math.round(((px - START) / inner) * Math.max(1, last))))
            }
            words={(index) =>
              `${props.names[index]}: ${lines.map((line) => `${line.values[index]} ${line.label.toLowerCase()}`).join(', ')}`
            }
            place={(index) => ({
              x: x(index),
              y: Math.min(...lines.map((line) => y(line.values[index] ?? 0))),
            })}
            tip={(index) => (
              <>
                <strong>{props.names[index]}</strong>
                {lines.map((line) => (
                  <span key={line.label} className={css.tipRow}>
                    <i data-tone={line.strong === true ? 'accent' : 'neutral'} />
                    {line.label}
                    <b>{line.values[index]}</b>
                  </span>
                ))}
              </>
            )}
          />
        </>
      )}
    </div>
  )
}
