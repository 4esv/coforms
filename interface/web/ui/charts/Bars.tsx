// Horizontal bars with their name before them and their value after them. Two
// parts at the most, and the key of the parts stands above the bars as the
// heading of the column.

import type { ReactNode } from 'react'
import { timeTicks } from '../../../app/performance.js'
import css from './charts.module.css'

export type BarTone = 'accent' | 'neutral' | 'quiet' | 'warning' | 'error'

export interface BarPart {
  readonly key: string
  readonly value: number
  readonly tone: BarTone
}

export interface Bar {
  readonly key: string
  readonly label: ReactNode
  readonly parts: readonly BarPart[]
  /** The words at the end: "3 d 4 h". */
  readonly value: ReactNode
  /** Under the name or the value, in the secondary colour. */
  readonly note?: ReactNode
}

export function Bars(props: {
  readonly bars: readonly Bar[]
  /** The whole width of a bar; absent when each bar is a whole of its own. */
  readonly most?: number
  /** What each tone is, over the bars. */
  readonly tones?: readonly { readonly tone: BarTone; readonly label: string }[]
  /** Draw a scale of time under the bars. */
  readonly times?: boolean
  /** The value is a sentence and needs more room than a number. */
  readonly wide?: boolean
}): ReactNode {
  const { most } = props
  return (
    <div className={css.bars} data-wide={props.wide === true ? '' : undefined} aria-hidden="true">
      {props.tones === undefined ? null : (
        <div className={css.barKey}>
          {props.tones.map((entry) => (
            <span key={entry.tone}>
              <i data-tone={entry.tone} />
              {entry.label}
            </span>
          ))}
        </div>
      )}
      {props.bars.map((bar) => {
        const whole = bar.parts.reduce((sum, part) => sum + part.value, 0)
        const scale = most ?? whole
        let start = 0
        return (
          <div key={bar.key} className={css.bar} data-bar={bar.key}>
            <span className={css.barName}>{bar.label}</span>
            <svg aria-hidden="true" className={css.barTrack} width="100%" height={16}>
              {scale === 0
                ? null
                : bar.parts.map((part) => {
                    const from = start
                    start += part.value
                    return part.value === 0 ? null : (
                      <rect
                        key={part.key}
                        data-tone={part.tone}
                        x={`${(from / scale) * 100}%`}
                        width={`${Math.max(0.4, (part.value / scale) * 100)}%`}
                        y={0}
                        height={16}
                      />
                    )
                  })}
            </svg>
            <span className={css.barValue}>
              {bar.value}
              {bar.note === undefined ? null : <span className={css.barNote}>{bar.note}</span>}
            </span>
          </div>
        )
      })}
      {props.times !== true || most === undefined || most === 0 ? null : (
        <div className={css.bar}>
          <span />
          <span className={css.barAxis}>
            {timeTicks(most).map((tick) => (
              <span key={tick.at} style={{ insetInlineStart: `${(tick.at / most) * 100}%` }}>
                {tick.label.replace(/ days?$/, ' d')}
              </span>
            ))}
          </span>
          <span />
        </div>
      )}
    </div>
  )
}
