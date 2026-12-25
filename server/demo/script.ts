// Issue #295, DE-4: the language of the demo history. A story is one
// submission: who wrote it, what it says and what people did with it. A time
// is `[workdays before today, time of day]`. The replay (replay.ts) runs the
// stories through the engine.

import type { JsonValue } from '../../engine/definition.js'
import type { FlowKey } from './flows/index.js'
import type { PersonKey } from './people.js'

/** Workdays before today, and a time of day. */
export type Moment = readonly [workdays: number, clock: string]

/** What the values of a form can name: a person's id, and a date some workdays from today. */
export type Facts = {
  readonly id: (person: PersonKey) => string
  readonly date: (workdays: number) => string
}

export type Values = (facts: Facts) => Readonly<Record<string, JsonValue>>

/** One thing that one person did. Without `by`, the person who wrote the submission did it. */
export type Act = { readonly at: Moment; readonly by?: PersonKey } & (
  | { readonly do: 'edit'; readonly values: Values }
  | { readonly do: 'submit'; readonly values?: Values }
  | { readonly do: 'claim' }
  | {
      readonly do: 'complete'
      readonly outcome: string
      readonly values?: Values
      readonly comment?: string
    }
  | {
      readonly do: 'decide'
      readonly outcome: string
      readonly comment?: string
      /** The part of the step that the person decides for (WF-6). */
      readonly part?: string
    }
  | { readonly do: 'send back'; readonly to: string; readonly comment: string }
  | { readonly do: 'take over'; readonly reason: string }
  | { readonly do: 'release'; readonly reason: string }
  | { readonly do: 'reassign'; readonly to: PersonKey; readonly reason: string }
  | { readonly do: 'withdraw'; readonly reason: string }
  | { readonly do: 'cancel'; readonly reason: string }
  | { readonly do: 'reopen' }
  | {
      /** A comment (VT-8). An `@` and a whole name in the text is a mention. */
      readonly do: 'comment'
      readonly text: string
      readonly about?: { readonly field: string }
      /** For the people who decide: the starter does not see it. */
      readonly private?: true
      /** An answer to the last comment that began a thread. */
      readonly reply?: true
    }
  | { readonly do: 'undo'; readonly reason: string }
  /** The agent of the person prepares a decision (AG-4). It changes nothing on the task. */
  | { readonly do: 'prepare' }
)

/** One submission. */
export type Story = {
  readonly name: string
  readonly flow: FlowKey
  readonly by: PersonKey
  readonly at: Moment
  readonly values: Values
  readonly acts: readonly Act[]
}

/** When the administrator set the forms up, and when the travel limit went from 1000 to 2000. */
export const SET_UP: Moment = [136, '08:05']
export const SECOND_VERSION: Moment = [62, '07:40']
/** When the approval of a vendor went from the procurement team to its director. */
export const VENDOR_VERSION: Moment = [17, '10:20']
/** When the contracts specialist got to read the contract requests. */
export const NEW_READER: Moment = [9, '14:05']
/** When finance began to work on the next travel limit, which is not published. */
export const TRAVEL_DRAFT: Moment = [2, '16:10']

/** One time that a person is away, and who stands in (AS-8). The days are counted as those of a moment. */
export type Away = {
  readonly person: PersonKey
  readonly standIn: PersonKey
  /** When the person set it. */
  readonly set: Moment
  /** The first day and the last one, in workdays from today; negative is in the past. */
  readonly from: number
  readonly until: number
  readonly note: string
}

/**
 * The chairs of two departments stand in for each other: Diane was away a month
 * ago, and Eleanor is away now, so what waits for her is in the inbox of Diane.
 * Helen has set hers for the week after next.
 */
export const AWAY: readonly Away[] = [
  {
    person: 'diane',
    standIn: 'eleanor',
    set: [27, '16:20'],
    from: -24,
    until: -15,
    note: 'Monica knows the budget lines. The accreditation visit can wait for me.',
  },
  {
    person: 'eleanor',
    standIn: 'diane',
    set: [5, '17:05'],
    from: -2,
    until: 7,
    note: 'Paul has the papers of each research proposal.',
  },
  {
    person: 'helen',
    standIn: 'samuel',
    set: [1, '11:40'],
    from: 8,
    until: 16,
    note: 'Anything over the limit of the sponsor goes to Daniel.',
  },
]

export const submit = (at: Moment, values?: Values): Act =>
  values === undefined ? { do: 'submit', at } : { do: 'submit', at, values }

export const claim = (by: PersonKey, at: Moment): Act => ({ do: 'claim', by, at })

export const say = (
  by: PersonKey,
  at: Moment,
  text: string,
  more: { readonly about?: string; readonly private?: true; readonly reply?: true } = {}
): Act => {
  const { about, ...rest } = more
  return { do: 'comment', by, at, text, ...rest, ...(about ? { about: { field: about } } : {}) }
}

/** The same day, some minutes later. */
export function later([workdays, clock]: Moment, minutes: number): Moment {
  const [hours, minute] = clock.split(':').map(Number)
  const total = hours * 60 + minute + minutes
  const two = (value: number): string => String(value).padStart(2, '0')
  return [workdays, `${two(Math.floor(total / 60))}:${two(total % 60)}`]
}

/** Take a task and finish it some minutes later, with what the person fills in or writes. */
export function decide(
  by: PersonKey,
  at: Moment,
  outcome: string,
  more: { readonly values?: Values; readonly comment?: string; readonly minutes?: number } = {}
): readonly Act[] {
  const { minutes = 14, ...rest } = more
  return [claim(by, at), { do: 'complete', by, at: later(at, minutes), outcome, ...rest }]
}

/** Take a task and return it with a comment. */
export function sendBack(
  by: PersonKey,
  at: Moment,
  comment: string,
  to = 'request'
): readonly Act[] {
  return [claim(by, at), { do: 'send back', by, at: later(at, 11), to, comment }]
}

/** One member of a group decides. */
export const vote = (by: PersonKey, at: Moment, comment: string, outcome = 'approve'): Act => ({
  do: 'decide',
  by,
  at,
  outcome,
  comment,
})

/** One person decides for one part of a step that several offices share (WF-6). */
export const voteFor = (
  part: string,
  by: PersonKey,
  at: Moment,
  comment: string,
  outcome = 'approve'
): Act => ({
  do: 'decide',
  by,
  at,
  outcome,
  part,
  comment,
})

/**
 * The time of one moment: a number of workdays before today and a time of day,
 * in the time zone of the process (`TZ`).
 */
export function timeOf(now: number, [workdays, clock]: Moment): number {
  const day = workday(now, -workdays)
  const [hours, minutes] = clock.split(':').map(Number)
  day.setHours(hours, minutes, 0, 0)
  return day.getTime()
}

/** The ISO date a number of workdays from today; negative is in the past. */
export function dateOf(now: number, workdays: number): string {
  const day = workday(now, workdays)
  const two = (value: number): string => String(value).padStart(2, '0')
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}`
}

/** The days that were asked for, by the time of today: a history asks for the same ones often. */
const known = new Map<string, number>()

/** The day that is a number of workdays from today, Monday to Friday. */
function workday(now: number, workdays: number): Date {
  const key = `${now} ${workdays}`
  const found = known.get(key)
  if (found !== undefined) return new Date(found)
  const day = new Date(now)
  const direction = workdays < 0 ? -1 : 1
  for (let left = Math.abs(workdays); left > 0; ) {
    day.setDate(day.getDate() + direction)
    if (day.getDay() !== 0 && day.getDay() !== 6) left -= 1
  }
  if (known.size > 5000) known.clear()
  known.set(key, day.getTime())
  return day
}
