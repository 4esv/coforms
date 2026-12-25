// A history: who did what and when, under the day it happened. The words of an
// event come from the caller; this draws them the same way everywhere.

import { Icon } from '@astryxdesign/core/Icon'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import { exactTime, type Tone } from '../lib/words.js'
import { useNow } from './status.js'
import css from './timeline.module.css'

export interface TimelineItem {
  readonly key: string | number
  readonly at: number
  /** "Omar Reyes approved Budget check": the name comes first. */
  readonly who: string
  readonly what: ReactNode
  readonly tone?: Tone
  readonly icon?: ComponentType<SVGProps<SVGSVGElement>>
  /** What somebody wrote with it. */
  readonly quote?: string | undefined
  /** A fact about it, in small words: what an agent had prepared. */
  readonly note?: string | undefined
  /** Delivery states, a result, a way to undo it. */
  readonly more?: ReactNode
  /** An event that was undone stays, and says so. */
  readonly undone?: boolean
  readonly type?: string
}

const dayOf = (at: number): number => new Date(at).setHours(0, 0, 0, 0)

function dayTitle(day: number, now: number): string {
  const days = Math.round((dayOf(now) - day) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return new Date(day).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(new Date(day).getFullYear() === new Date(now).getFullYear() ? {} : { year: 'numeric' }),
  })
}

export function Timeline({ items }: { readonly items: readonly TimelineItem[] }): ReactNode {
  const now = useNow()
  const days: { readonly day: number; readonly items: TimelineItem[] }[] = []
  for (const item of items) {
    const day = dayOf(item.at)
    const last = days.at(-1)
    if (last?.day === day) last.items.push(item)
    else days.push({ day, items: [item] })
  }
  return (
    <div className={css.timeline} data-timeline="">
      {days.map((group) => (
        <section key={group.day} aria-label={dayTitle(group.day, now)}>
          <h3>{dayTitle(group.day, now)}</h3>
          <ol>
            {group.items.map((item) => (
              <li
                key={item.key}
                data-timeline-seq={item.key}
                data-timeline-type={item.type}
                data-timeline-undone={item.undone === true ? '' : undefined}
              >
                <span className={css.mark} data-tone={item.tone ?? 'neutral'} aria-hidden="true">
                  {item.icon === undefined ? null : (
                    <Icon icon={item.icon} size="xsm" color="inherit" />
                  )}
                </span>
                <div className={css.body}>
                  <p>
                    <strong>{item.who}</strong> {item.what}
                    {item.undone === true ? <span className={css.quiet}> (undone)</span> : null}
                  </p>
                  {item.quote === undefined ? null : <blockquote>{item.quote}</blockquote>}
                  {item.note === undefined ? null : <p className={css.quiet}>{item.note}</p>}
                  {item.more}
                </div>
                <time dateTime={new Date(item.at).toISOString()} title={exactTime(item.at)}>
                  {new Date(item.at).toLocaleTimeString(undefined, {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </time>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}
