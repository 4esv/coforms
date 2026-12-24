import { expect, test } from 'vitest'
import { type InstanceView, RequestRefused } from '../client/client.js'
import { answerText } from './controls.js'
import { groupOf, humanize, nameOf, reasonOf, routeOf, statusLine } from './format.js'
import { slugFrom } from './pages/newflow.js'
import { submitLabel } from './pages/start.js'
import { instanceHref, routeOf as pageOf, slugOf } from './shell.js'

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
  expect(route[2]?.targets).toEqual(['Ana Ruiz', 'Team chairs'])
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
  expect(statusLine(view)).toBe('Step 2 of 3: committee has 1 of 2 approvals.')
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

test('ADR 0018 a submission that an outcome ended says how, who, where and why', () => {
  const ended = (result: string, comment?: string) =>
    statusLine({
      status: { step: 2, totalSteps: 3, state: 'done', result, skipped: [] },
      tracker: [],
      names: { [ANA]: 'Ana Ruiz' },
      ended: { result, step: 'finance', outcome: 'reject', by: ANA, at: 1, comment },
    } as unknown as InstanceView)
  expect(ended('rejected', 'Over budget')).toBe('Rejected by Ana Ruiz at Finance: Over budget')
  expect(ended('no-action')).toBe('Ended: no action by Ana Ruiz at Finance')
})
