// Each request as a dot at the day it finished and the time it took, with the
// median of each month over them: the trend and what it is made of in one place.

import { type ReactNode, useState } from 'react'
import { timeTicks } from '../../../app/performance.js'
import css from './charts.module.css'
import { Reader, useWidth } from './frame.js'

export interface Dot {
  readonly key: string
  /** From 0 to 1 over the period. */
  readonly x: number
  readonly ms: number
  readonly title: string
  readonly detail: string
}

export interface Level {
  readonly from: number
  readonly to: number
  /** The name of the time that it covers: "Oct". */
  readonly name: string
  /** Absent when there are too few dots for one. */
  readonly ms?: number
  readonly label: string
}

const HEIGHT = 264
const TOP = 14
const BOTTOM = 26
const START = 46
const END = 14

export function DotChart(props: {
  readonly label: string
  /** In the order that the arrow keys read them. */
  readonly dots: readonly Dot[]
  readonly levels: readonly Level[]
  readonly onOpen: (index: number) => void
}): ReactNode {
  const { dots, levels } = props
  const [box, width] = useWidth()
  const [at, setAt] = useState<number | undefined>(undefined)
  const most = Math.max(1, ...dots.map((dot) => dot.ms)) * 1.06
  const inner = Math.max(1, width - START - END)
  const x = (share: number): number => START + share * inner
  const y = (ms: number): number => TOP + (1 - ms / most) * (HEIGHT - TOP - BOTTOM)
  const chosen = at === undefined ? undefined : dots[at]
  return (
    <div className={css.plot} ref={box} style={{ blockSize: HEIGHT }}>
      {width === 0 ? null : (
        <>
          <svg width={width} height={HEIGHT} aria-hidden="true">
            {timeTicks(most).map((tick) => (
              <g key={tick.at}>
                <line
                  className={tick.at === 0 ? css.base : css.grid}
                  x1={START}
                  x2={START + inner}
                  y1={y(tick.at)}
                  y2={y(tick.at)}
                />
                <text
                  className={css.tick}
                  x={START - 8}
                  y={y(tick.at)}
                  dy="0.32em"
                  textAnchor="end"
                >
                  {tick.label.replace(/ days?$/, ' d')}
                </text>
              </g>
            ))}
            {levels.map((level) => {
              const room = (level.to - level.from) * inner
              return (
                <g key={level.from}>
                  {level.from === 0 ? null : (
                    <line
                      className={css.grid}
                      x1={x(level.from)}
                      x2={x(level.from)}
                      y1={TOP}
                      y2={HEIGHT - BOTTOM}
                    />
                  )}
                  {room < 26 ? null : (
                    <text
                      className={css.tick}
                      x={x((level.from + level.to) / 2)}
                      y={HEIGHT - 6}
                      textAnchor="middle"
                    >
                      {level.name}
                    </text>
                  )}
                </g>
              )
            })}
            {dots.map((dot) => (
              <circle key={dot.key} className={css.dot} cx={x(dot.x)} cy={y(dot.ms)} r={4} />
            ))}
            {levels.map((level) =>
              level.ms === undefined ? null : (
                <g key={level.from} className={css.level}>
                  <line
                    x1={x(level.from) + 4}
                    x2={x(level.to) - 4}
                    y1={y(level.ms)}
                    y2={y(level.ms)}
                  />
                  {(level.to - level.from) * inner < 44 ? null : (
                    <text x={x(level.from) + 5} y={y(level.ms) - 7}>
                      {level.label}
                    </text>
                  )}
                </g>
              )
            )}
            {chosen === undefined ? null : (
              <circle className={css.dotOn} cx={x(chosen.x)} cy={y(chosen.ms)} r={6} />
            )}
          </svg>
          <Reader
            label={props.label}
            count={dots.length}
            at={at}
            onAt={setAt}
            width={width}
            nearest={(px, py) => {
              let best: { index: number; far: number } | undefined
              for (const [index, dot] of dots.entries()) {
                const far = Math.hypot(x(dot.x) - px, y(dot.ms) - py)
                if (far < (best?.far ?? 28)) best = { index, far }
              }
              return best?.index
            }}
            words={(index) => `${dots[index]?.title}, ${dots[index]?.detail}`}
            place={(index) => ({ x: x(dots[index]?.x ?? 0), y: y(dots[index]?.ms ?? 0) })}
            tip={(index) => (
              <>
                <strong>{dots[index]?.title}</strong>
                <span className={css.tipRow}>{dots[index]?.detail}</span>
              </>
            )}
            onOpen={props.onOpen}
          />
        </>
      )}
    </div>
  )
}
