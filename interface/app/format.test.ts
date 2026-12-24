import { expect, test } from 'vitest'
import { type InstanceView, RequestRefused } from '../client/client.js'
import { answerText } from './controls.js'
import {
  conditionWords,
  dateValue,
  dayLabel,
  fieldWords,
  groupOf,
  humanize,
  lateness,
  lateWords,
  moneyValue,
  nameOf,
  namesOr,
  reasonOf,
  routeOf,
  shortDate,
} from './format.js'
import { slugFrom } from './pages/newflow.js'
import { submitLabel } from './pages/start.js'
import { instanceHref, routeOf as pageOf, slugOf } from './shell.js'
import { standingOf } from './standing.js'

const ANA = '7f3a21bc-0d1e-4f55-9a43-0123456789ab'

test('#290 the route of a form names who each step is for', () => {
  const route = routeOf(
    {
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [{ key: 'advisor', control: 'user', label: 'Your advisor' }],
        },
        { key: 'advisor', targets: [{ field: 'advisor' }] },
        { key: 'dept-chair', targets: [{ user: ANA }, { team: 'chairs' }], skipWhen: true },
      ],
    },
    { [ANA]: 'Ana Ruiz' }
  )
  expect(route.map((step) => step.name)).toEqual(['Request', 'Advisor', 'Dept chair'])
  expect(route[1]?.targets).toEqual(['The person in "Your advisor"'])
  expect(route[2]?.targets).toEqual(['Ana Ruiz', 'Chairs team'])
  expect(submitLabel(route)).toBe('Send to Advisor')
  // A condition may skip the next step, so the label promises nothing.
  expect(submitLabel(route, 1)).toBe('Send')
  expect(submitLabel(route, 2)).toBe('Finish')
  expect(routeOf(undefined)).toEqual([])
})

test('#290 a group step reads as approvals, not as a task that waits for one person', () => {
  const step = {
    key: 'committee',
    state: 'unopened',
    required: 2,
    approves: 'approve',
    decisions: [
      { actor: 'user:ana', outcome: 'approve', at: 1 },
      { actor: 'user:lee', outcome: 'reject', at: 2 },
    ],
    pending: ['user:jordan'],
  }
  expect(groupOf(step)).toMatchObject({ required: 2, approvals: 1, pending: ['user:jordan'] })
  expect(groupOf({ key: 'advisor', state: 'unopened' })).toBeUndefined()
  const view = {
    status: { step: 2, totalSteps: 3, currentStep: 'committee', state: 'in-progress', skipped: [] },
    tracker: [step],
  } as unknown as InstanceView
  expect(standingOf(view, { actor: 'user:jordan', now: 0 })).toMatchObject({
    key: 'open',
    sentence: '1 of 2 approvals so far. Waiting for you.',
    place: 'Step 2 of 3: Committee.',
  })
})

test('#290 a refusal reads as a sentence and keeps what it names', () => {
  const refused = (text: string): string => reasonOf(new RequestRefused(409, text, []))
  expect(refused('step request: summary is required (FM-4)')).toBe('Summary is required')
  expect(refused('instance: starting flow:x requires the scope instance.start (AC-1)')).toBe(
    'Starting flow:x requires the scope instance.start'
  )
  expect(reasonOf(new Error('no'))).toBe('no')
})

test('names, keys and answers read as words', () => {
  expect(nameOf(ANA)).toBe('7f3a21bc')
  expect(nameOf('user:ana')).toBe('user:ana')
  expect(nameOf(ANA, { [ANA]: 'Ana Ruiz' })).toBe('Ana Ruiz')
  expect(humanize('dept_chair-review')).toBe('Dept chair review')
  expect(answerText(true)).toBe('Yes')
  expect(answerText(['a', 'b'])).toBe('a, b')
  expect(answerText([{ course: 'CS 101', credits: 3 }])).toBe('Course: CS 101, Credits: 3')
  expect(answerText(ANA, { [ANA]: 'Ana Ruiz' })).toBe('Ana Ruiz')
  expect(answerText(undefined)).toBe('')
  expect(slugFrom('  Leave request (Año 1) ')).toBe('leave-request-ano-1')
})

test('#290 a URL names one page, and the harness link keeps its principal', () => {
  const section = (search: string): string => pageOf(new URL(`http://forms.test/${search}`)).section
  expect(['', '?forms=1', '?new=1', '?inbox=1&tab=my'].map(section)).toEqual([
    'home',
    'forms',
    'forms',
    'home',
  ])
  expect(
    ['?flow=a', '?flow=a&builder=1', '?flow=a&instance=b', '?submissions=1'].map(section)
  ).toEqual(['forms', 'forms', 'submissions', 'submissions'])
  expect(['?teams=1', '?queue=1', '?changes=1&flow=a'].map(section)).toEqual([
    'people',
    'activity',
    'activity',
  ])
  const harness = new URL('http://forms.test/app/?slug=leave&actor=user%3Aana')
  expect(slugOf(harness)).toBe('leave')
  expect(instanceHref(harness, 'leave', 'i-1')).toBe(
    '/app/?flow=leave&instance=i-1&actor=user%3Aana'
  )
})

test('#290 VT-3 the status reads like a person wrote it', () => {
  const at = (status: object, step: object = {}, more: object = {}): InstanceView =>
    ({
      status: { step: 2, totalSteps: 4, currentStep: 'manager', state: 'unopened', ...status },
      tracker: [{ key: 'manager', state: 'unopened', ...step }],
      names: { owen: 'Owen Trask', me: 'Dilys Morgan' },
      ...more,
    }) as unknown as InstanceView
  const me = { id: 'me', displayName: 'Dilys Morgan' }
  const owen = { id: 'owen', displayName: 'Owen Trask' }
  const reader = { actor: 'me', now: 10, assignees: [me, owen] }
  expect(standingOf(at({}), reader)).toEqual({
    key: 'open',
    label: 'In progress',
    tone: 'info',
    sentence: 'Waiting for Owen Trask or you.',
    place: 'Step 2 of 4: Manager.',
  })
  expect(standingOf(at({}, { dueAt: 5 }), reader)).toMatchObject({ key: 'late', label: 'Overdue' })
  expect(standingOf(at({ holder: 'owen' }), reader).sentence).toBe('Owen Trask is working on it.')
  expect(standingOf(at({ holder: 'me' }), reader).sentence).toBe('You are working on it.')
  expect(standingOf(at({}), { actor: 'me', now: 10 }).sentence).toBe(
    'Waiting for someone to open it.'
  )
  expect(standingOf(at({ queue: 'unroutable' }), reader).key).toBe('stuck')
  expect(standingOf(at({ state: 'done' }), reader)).toMatchObject({ stamp: 'Done', tone: 'good' })
  expect(standingOf(at({ state: 'done' }, { state: 'skipped' }), reader).sentence).toBe(
    'Done: 4 steps completed, 1 skipped.'
  )
  const ended = { result: 'rejected', step: 'manager', by: 'owen', comment: 'Too late' }
  expect(standingOf(at({ state: 'done' }, {}, { ended }), reader)).toEqual({
    key: 'ended',
    label: 'Rejected',
    tone: 'bad',
    sentence: 'Rejected by Owen Trask at Manager.',
    reason: 'Too late',
    stamp: 'Rejected',
  })
  expect(
    standingOf(at({ state: 'cancelled' }, {}, { closedBy: 'owen', closeReason: 'Twice' }), reader)
      .sentence
  ).toBe('Cancelled by Owen Trask: Twice')
  expect(namesOr([owen, me], 'me', 3)).toBe('you or 4 others')
  expect(namesOr([owen], 'me', 1)).toBe('Owen Trask or 1 other')
})

test('#290 VT-2 a time is short, in the locale of the reader, and a finished step says only that it was late', () => {
  const day = 86_400_000
  const now = new Date(2026, 11, 24, 9).getTime()
  expect(shortDate(new Date(2026, 11, 14).getTime(), now, 'en-US')).toBe('Dec 14')
  expect(shortDate(new Date(2025, 11, 14).getTime(), now, 'en-US')).toBe('Dec 14, 2025')
  expect(shortDate(new Date(2026, 11, 14).getTime(), now, 'de-DE')).toBe('14. Dez.')
  expect(dayLabel(new Date(2026, 11, 24, 23).getTime(), now, 'en-US')).toBe('today')
  expect(dayLabel(now + 3 * day, now, 'en-US')).toBe('Sunday')
  expect(dayLabel(now - 3 * day, now, 'en-US')).toBe('Dec 21')
  expect(dateValue('2026-12-29', now, 'en-US')).toBe('Dec 29')
  expect(dateValue('soon', now, 'en-US')).toBe('soon')
  expect(moneyValue(5600, 'en-US')).toBe('5,600.00')
  expect(lateness(now, now - day)).toBeUndefined()
  expect(lateness(undefined, now)).toBeUndefined()
  expect(lateness(now - 2 * day, now)).toBe('2 days late')
})

test('#290 FM-5 a condition reads with the labels of its fields', () => {
  const fields = fieldWords({
    steps: [
      {
        key: 'request',
        sections: [
          { key: 'a', fields: [{ key: 'hands_on', control: 'yes-no', label: 'Hands on' }] },
          { key: 'b', fields: [{ key: 'total', control: 'money', label: 'Total' }] },
        ],
      },
    ],
  })
  const words = (tree: unknown): string => conditionWords(tree, fields, 'en-US')
  expect(words({ '==': [{ var: 'hands_on' }, 'no'] })).toBe('Hands on is No')
  expect(
    words({ and: [{ '<=': [{ var: 'total' }, 5000] }, { '!=': [{ var: 'room' }, 'A'] }] })
  ).toBe('Total is at most 5,000.00 and Room is not A')
  expect(words({ ts: 'x', label: 'The trip is short' })).toBe('The trip is short')
  fields.set('urgent', { label: 'Is it urgent?', control: 'yes-no' })
  expect(words({ '==': [{ var: 'urgent' }, 'no'] })).toBe('Is it urgent? No')
  expect(words({ odd: 1 })).toBe('its condition applied')
})

test('I14 a change made offline says when it was received, and any other says nothing', () => {
  expect(lateWords({})).toBe('')
  expect(lateWords({ receivedAt: Date.UTC(2026, 11, 24, 12) }, 'en-US')).toMatch(
    /^made offline, received Dec 24, 2026/
  )
})
