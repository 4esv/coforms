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
  | { readonly do: 'decide'; readonly outcome: string; readonly comment: string }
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
