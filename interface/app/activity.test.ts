import { expect, test } from 'vitest'
import type { TimelineEntry } from '../client/client.js'
import { dayHeading, daysOf, type FeedNames, foldedSentence, sentenceOf } from './activity.js'
import { sentence, withAgent } from './timeline.js'

// Issue #290, VT-6: the change feed reads as sentences.

const DAY = 86_400_000
const NOON = new Date(2026, 11, 23, 12).getTime()
const names: FeedNames = {
  people: { dilys: 'Dilys Morgan', kofi: 'Kofi Mensah' },
  forms: new Map([['travel-request', 'Travel request']]),
}
let seq = 100
const entry = (type: string, over: Partial<TimelineEntry> = {}): TimelineEntry => {
  seq -= 1
  return { seq, at: NOON, type, actor: 'dilys', ...over }
}
const text = (one: TimelineEntry): string =>
  sentenceOf(one, names)
    .map((part) => (typeof part === 'string' ? part : part.text))
    .join('')

test('#290 VT-6 an entry says what happened in plain words', () => {
  const flow = 'travel-request'
  const on = { flow, instance: '1ae97e20-ba37-4f97-b1fe-dfa37ede1e47', step: 'manager' }
  expect(text(entry('config.definition.changed@1', { flow }))).toBe(
    'changed the Travel request form'
  )
  expect(text(entry('step.completed@1', { ...on, outcome: 'approve' }))).toBe(
    'approved Travel request No. 1AE97E at Manager'
  )
  expect(text(entry('step.sent-back@1', on))).toBe('sent Travel request No. 1AE97E back to Manager')
  expect(text(entry('task.reassigned@1', { ...on, person: 'kofi' }))).toBe(
    'gave Travel request No. 1AE97E at Manager to Kofi Mensah'
  )
  expect(
    text(
      entry('config.team.changed@1', { team: 'facilities', change: 'member-added', person: 'kofi' })
    )
  ).toBe('added Kofi Mensah to the team facilities')
  expect(text(entry('config.grant.changed@1', { flow, person: 'finance' }))).toBe(
    'changed what the team finance may do on the Travel request form'
  )
  expect(text(entry('timer.fired@1', { ...on, change: 'escalation' }))).toBe(
    'Travel request No. 1AE97E passed its deadline at Manager'
  )
  expect(text(entry('step.signed@1', on)), 'a type the page does not know').toBe(
    'step signed: Travel request No. 1AE97E at Manager'
  )
})

test('#290 VT-6 a day holds its entries, and what nobody did by hand is one line', () => {
  const days = daysOf(
    [
      entry('identity.principal.updated@1'),
      entry('instance.submitted@1'),
      entry('identity.principal.updated@1'),
      entry('timer.fired@1', { at: NOON - DAY, change: 'reminder' }),
      entry('timer.fired@1', { at: NOON - DAY, change: 'escalation' }),
      entry('timer.fired@1', { at: NOON - DAY, change: 'reminder' }),
    ],
    NOON
  )
  expect(days.map((day) => [day.label, day.lines.map((line) => line.entries.length)])).toEqual([
    ['Today', [1, 2]],
    ['Yesterday', [1, 2]],
  ])
  const reminders = days[1]?.lines[1]
  if (reminders === undefined) throw new Error('no reminders')
  expect(foldedSentence(reminders, names).parts).toEqual(['2 reminders went out'])
  expect(dayHeading(NOON - 2 * DAY, NOON)).toBe('Monday 21 December')
  expect(dayHeading(NOON - 365 * DAY, NOON)).toBe('Tuesday 23 December 2025')
})

test('#315 AG-2 AG-4 the history names the agent, and a proposal reads as one', () => {
  expect(withAgent('Dilys Morgan', { name: 'Desk helper' })).toBe(
    'Dilys Morgan, through Desk helper,'
  )
  expect(withAgent('Dilys Morgan', undefined)).toBe('Dilys Morgan')
  expect(sentence(entry('task.prepared@1', { step: 'manager' }))).toBe('prepared a decision')
})
