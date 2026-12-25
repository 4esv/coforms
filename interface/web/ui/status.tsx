// How a state, a person and a time look, everywhere. The words come from
// lib/words.ts; a tone is one of five, and no screen picks a colour itself.

import { Avatar } from '@astryxdesign/core/Avatar'
import { Badge } from '@astryxdesign/core/Badge'
import { Icon } from '@astryxdesign/core/Icon'
import { Tooltip } from '@astryxdesign/core/Tooltip'
import { type ComponentProps, type ReactNode, useSyncExternalStore } from 'react'
import { givenName } from '../../app/format.js'
import type { AwayNote } from '../../client/client.js'
import { awayWords } from '../lib/away.js'
import { useSession } from '../lib/session.js'
import { currentTime } from '../lib/sources.js'
import { dueWords, exactTime, type StatusWords, shortDate, type Tone } from '../lib/words.js'
import css from './status.module.css'

/** A state with its words and tone: that of a request, or of a form, a connection, an email. */
export type State = Omit<StatusWords, 'key'> & { readonly key: string }

/**
 * A state in a table or a list. Three things tell one from another: its word,
 * its dot (a ring while nobody took it, filled while somebody works on it) and
 * its weight, which is stronger where somebody has to look.
 */
export function StatusText(props: {
  readonly status: State
  /** Where it stands, after the state: the step of a request. */
  readonly at?: string | undefined
}): ReactNode {
  const { status, at } = props
  const strong = status.tone === 'warning' || status.tone === 'error' || status.key === 'in-review'
  return (
    <span className={css.status} data-status={status.key}>
      <span
        aria-hidden="true"
        className={css.dot}
        data-tone={status.tone}
        data-ring={status.key === 'waiting' || status.key === 'draft' ? '' : undefined}
      />
      <span
        className={at === undefined ? 'truncate' : css.word}
        data-strong={strong ? '' : undefined}
      >
        {status.label}
      </span>
      {at === undefined ? null : <span className={`truncate ${css.at}`}>{at}</span>}
    </span>
  )
}

const BADGE: Readonly<Record<Tone, 'neutral' | 'info' | 'success' | 'warning' | 'error'>> = {
  neutral: 'neutral',
  accent: 'info',
  success: 'success',
  warning: 'warning',
  error: 'error',
}

/** The state of the one thing that a page is about, beside its title. */
export function StatusBadge({ status }: { readonly status: State }): ReactNode {
  return (
    <span data-status={status.key}>
      <Badge variant={BADGE[status.tone]} label={status.label} />
    </span>
  )
}

/** The initials of a person, beside the name that a screen reader says: they come from the name alone. */
export function Face(props: {
  readonly name: string
  readonly size: ComponentProps<typeof Avatar>['size']
}): ReactNode {
  return <Avatar name={givenName(props.name)} size={props.size} tooltip={false} alt="" />
}

/** A person: a small avatar and the name. The reader is "You". */
export function Person(props: {
  readonly id?: string
  readonly name: string
  /** The name alone, where the row has little room. */
  readonly bare?: boolean
  readonly strong?: boolean
  /** In a list of everybody the reader stands with a name too: "Eric Halvorsen (you)". */
  readonly named?: boolean
}): ReactNode {
  const { me } = useSession()
  const you = props.id === me.id
  const name = !you ? props.name : props.named === true ? `${props.name} (you)` : 'You'
  if (props.bare === true) return <span className="truncate">{name}</span>
  return (
    <span className={css.person}>
      <span aria-hidden="true" className={css.avatar}>
        <Face name={props.name} size={20} />
      </span>
      <span className="truncate" data-strong={props.strong === true ? '' : undefined}>
        {name}
      </span>
    </span>
  )
}

/** Until when the person before it is away, and who stands in (AS-8). Nothing for everybody else. */
export function Away({ note }: { readonly note: AwayNote | undefined }): ReactNode {
  const now = useNow()
  if (note === undefined) return null
  return (
    <span className={css.away} data-away="">
      {awayWords(note, now)}
    </span>
  )
}

let minute = currentTime()
const ticks = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
/** The present time, moving once a minute, so a page left open stays true. */
export function useNow(): number {
  return useSyncExternalStore(
    (listener) => {
      ticks.add(listener)
      timer ??= setInterval(() => {
        minute = currentTime()
        for (const tick of [...ticks]) tick()
      }, 60_000)
      return () => {
        ticks.delete(listener)
        if (ticks.size === 0 && timer !== undefined) {
          clearInterval(timer)
          timer = undefined
        }
      }
    },
    () => minute
  )
}

/** A date as a table shows it, with the exact time behind it. */
export function When({ at }: { readonly at: number | undefined }): ReactNode {
  const now = useNow()
  if (at === undefined) return <None />
  return (
    <Tooltip content={exactTime(at)}>
      <time dateTime={new Date(at).toISOString()} className={css.when}>
        {shortDate(at, now)}
      </time>
    </Tooltip>
  )
}

/** The due time: calm, soon, or late with an icon, never by colour alone. */
export function Due(props: {
  readonly at: number | undefined
  /** The step ended, so its due time is history. */
  readonly over?: boolean
  /** In a line without a heading: "Due 28 Dec". */
  readonly inline?: boolean
}): ReactNode {
  const now = useNow()
  if (props.at === undefined) return <None label="No due date" />
  if (props.over === true) return <When at={props.at} />
  const words = dueWords(props.at, now)
  const { tone } = words
  const text = props.inline === true && tone === 'neutral' ? `Due ${words.text}` : words.text
  return (
    <Tooltip content={exactTime(props.at)}>
      <time
        dateTime={new Date(props.at).toISOString()}
        className={css.due}
        data-tone={tone}
        data-overdue={tone === 'error' ? '' : undefined}
      >
        {tone === 'error' ? <Icon icon="clock" size="xsm" color="inherit" /> : null}
        {text}
      </time>
    </Tooltip>
  )
}

/** Nothing to say here. */
export function None({ label = 'None' }: { readonly label?: string }): ReactNode {
  return (
    <span className={css.none}>
      <span aria-hidden="true">–</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}
