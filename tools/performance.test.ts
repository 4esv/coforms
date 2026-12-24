import { expect, test } from 'vitest'
import type { BoardRow } from '../engine/board.js'
import type { FlowDefinition } from '../engine/definition.js'
import type { Event } from '../engine/operation.js'
import { flowPerformance, type Performed, timesOf, weekOf } from '../engine/performance.js'
import { staysOf } from '../engine/stays.js'

// VT-9, VT-4, I4, I6: how a form performs over time. Every number here is
// worked out by hand in the comment beside it.

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Monday 2 November 2026, 00:00 UTC. */
const MONDAY = Date.UTC(2026, 10, 2)

const definition: FlowDefinition = {
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }] },
    { key: 'manager', targets: [{ user: 'okafor' }], deadlineMinutes: 24 * 60 },
    { key: 'committee', targets: [{ group: 'chairs' }], completion: 'all' },
  ],
}

let seq = 0
const event = (type: string, at: number, payload: object = {}): Event => {
  seq += 1
  return { seq, operationId: `op-${seq}`, type, at, payload: { instanceId: 'one', ...payload } }
}
const submitted = (at: number) =>
  event('instance.submitted@1', at, { step: 'request', currentStep: 'manager' })
const claimed = (at: number) => event('step.claimed@1', at, { step: 'manager', holder: 'okafor' })
const approved = (at: number, next: object) =>
  event('step.completed@1', at, { step: 'manager', outcome: 'approve', ...next })

test('VT-9 a stay splits into the time nobody had the task and the time somebody did', () => {
  const [stay] = staysOf(definition, [
    event('instance.started@1', 0),
    submitted(10),
    claimed(40), // 30 waiting
    event('task.released@1', 50, { step: 'manager' }), // 10 working
    event('step.claimed@1', 70, { step: 'manager', holder: 'ana' }), // 20 waiting
    event('step.taken-over@1', 80, { step: 'manager', from: 'ana', to: 'okafor' }), // 10 working
    approved(100, { done: true }), // 20 working
  ])
  expect(stay).toEqual({
    step: 'manager',
    from: 10,
    to: 100,
    end: 'completed',
    waitingMs: 50,
    workingMs: 40,
    choices: ['approve'],
    takeovers: 1,
  })
})

test('VT-9 VT-4 a form that came back is a stay of its starter, and the first draft is none', () => {
  const stays = staysOf(definition, [
    event('instance.started@1', 0),
    submitted(100),
    claimed(150),
    event('step.sent-back@1', 160, { from: 'manager', to: 'request' }),
    submitted(460),
  ])
  expect(stays.map(({ step, from, to, end }) => [step, from, to, end])).toEqual([
    ['manager', 100, 160, 'sent-back'],
    ['request', 160, 460, 'completed'],
    ['manager', 460, undefined, undefined],
  ])
  expect(stays[0]?.choices).toEqual(['send_back'])
  expect(stays[1]).toMatchObject({ waitingMs: 0, workingMs: 300 })
})

test('VT-9 AS-7 a committee waits until its first decision, and each choice counts', () => {
  const stay = staysOf(definition, [
    submitted(0),
    approved(10, { currentStep: 'committee' }),
    event('step.decided@1', 30, { step: 'committee', outcome: 'approve' }),
    event('step.decided@1', 60, { step: 'committee', outcome: 'approve' }),
    event('step.completed@1', 90, {
      step: 'committee',
      outcome: 'reject',
      decision: true,
      done: true,
    }),
  ])[1]
  expect(stay).toMatchObject({ waitingMs: 20, workingMs: 60 })
  expect(stay?.choices).toEqual(['approve', 'approve', 'reject'])
})

test('VT-9 AS-7 a step that closed because a decider left has no choice for it', () => {
  const stay = staysOf(definition, [
    submitted(0),
    approved(10, { currentStep: 'committee' }),
    event('step.completed@1', 90, {
      step: 'committee',
      outcome: 'approve',
      decision: false,
      done: true,
    }),
  ])[1]
  expect(stay?.choices).toEqual([])
})

test('VT-9 WF-5 a withdrawal cuts a stay off, and its undo lets it go on', () => {
  const log = [submitted(0), claimed(10), event('instance.withdrawn@1', 30, { step: 'manager' })]
  expect(staysOf(definition, log)).toMatchObject([{ to: 30, end: 'closed' }])
  const again = [...log, event('instance.undone@1', 40, { step: 'manager' }), approved(50, {})]
  expect(staysOf(definition, again)).toMatchObject([
    { from: 0, to: 50, end: 'completed', waitingMs: 10, workingMs: 40 },
  ])
})

test('VT-9 four values are shown as they are; five have a median and a slowest tenth', () => {
  expect(timesOf([])).toEqual({ count: 0 })
  expect(timesOf([4, 1, 3, 2])).toEqual({ count: 4, values: [1, 2, 3, 4] })
  expect(timesOf([50, 10, 40, 20, 30])).toEqual({ count: 5, medianMs: 30, slowestTenthMs: 50 })
  // Ten values: the median is between 5 and 6, and the ninth of ten is 9.
  expect(timesOf([1, 2, 3, 4, 5, 6, 7, 8, 9, 100])).toEqual({
    count: 10,
    medianMs: 6,
    slowestTenthMs: 9,
  })
})

test('VT-9 a week begins on Monday at midnight UTC', () => {
  expect(weekOf(MONDAY)).toBe(MONDAY)
  expect(weekOf(MONDAY + 7 * DAY - 1)).toBe(MONDAY)
  expect(weekOf(MONDAY - 1)).toBe(MONDAY - 7 * DAY)
})

/** Sent at `at`, waited, worked on, and finished. */
const performed = (id: string, at: number, waited: number, worked: number): Performed => ({
  definition,
  stays: staysOf(definition, [
    submitted(at),
    claimed(at + waited),
    approved(at + waited + worked, { done: true }),
  ]),
  row: row(id, { state: 'done', submittedAt: at, doneAt: at + waited + worked }),
})

const row = (id: string, over: Partial<BoardRow> = {}): BoardRow => ({
  id,
  number: id,
  flow: 'travel',
  definitionVersion: 'hash-1',
  starter: 'sam',
  state: 'waiting',
  currentStep: 'manager',
  stepIndex: 2,
  stepCount: 3,
  steps: [],
  assignees: [],
  unroutable: false,
  overdue: false,
  revisions: 0,
  ...over,
})

const FIVE = [
  // Waits of 1, 2, 3, 30 and 4 hours, each worked on for 1 hour; one a day from Monday.
  performed('a', MONDAY, HOUR, HOUR),
  performed('b', MONDAY + DAY, 2 * HOUR, HOUR),
  performed('c', MONDAY + 2 * DAY, 3 * HOUR, HOUR),
  performed('d', MONDAY + 3 * DAY, 30 * HOUR, HOUR),
  performed('e', MONDAY + 7 * DAY, 4 * HOUR, HOUR),
]
const PERIOD = { from: MONDAY, to: MONDAY + 14 * DAY }

test('VT-9 the numbers of a period, worked out by hand', () => {
  const read = flowPerformance(definition, FIVE, PERIOD)
  expect(read.totals).toEqual({
    started: 5,
    finished: 5,
    withdrawn: 0,
    cancelled: 0,
    open: 0,
    // Ends after 2, 3, 4, 31 and 5 hours.
    endToEnd: { count: 5, medianMs: 4 * HOUR, slowestTenthMs: 31 * HOUR },
  })
  expect(read.weeks).toEqual([
    { from: MONDAY, started: 4, finished: 4, ended: 0 },
    { from: MONDAY + 7 * DAY, started: 1, finished: 1, ended: 0 },
  ])
  expect(read.steps[1]).toMatchObject({
    key: 'manager',
    passes: 5,
    submissions: 5,
    time: { medianMs: 4 * HOUR },
    waiting: { medianMs: 3 * HOUR, slowestTenthMs: 30 * HOUR },
    working: { medianMs: HOUR },
    // Only the one of 31 hours is over the deadline of 24.
    late: 1,
    outcomes: [{ outcome: 'approve', count: 5 }],
  })
  expect(read.finding).toEqual({
    step: 'manager',
    part: 'waiting',
    passes: 5,
    ms: 3 * HOUR,
    ofMs: 4 * HOUR,
  })
})

test('VT-9 a step with few passes is named as the slowest without a typical time', () => {
  const slow: Performed = {
    ...performed('f', MONDAY, HOUR, 0),
    stays: staysOf(definition, [
      submitted(MONDAY),
      approved(MONDAY + HOUR, { currentStep: 'committee' }),
      event('step.completed@1', MONDAY + 9 * DAY, { step: 'committee', outcome: 'approve' }),
    ]),
  }
  const read = flowPerformance(definition, [...FIVE, slow], PERIOD)
  expect(read.finding).toEqual({ step: 'committee', part: 'waiting', passes: 1 })
})

test('VT-9 a period holds what started, finished or ended inside it', () => {
  // From Tuesday: b started, a finished on Monday and is out.
  const read = flowPerformance(definition, FIVE, { from: MONDAY + DAY, to: MONDAY + 4 * DAY })
  expect(read.totals).toMatchObject({ started: 3, finished: 2 })
  expect(read.totals.endToEnd).toEqual({ count: 2, values: [3 * HOUR, 4 * HOUR] })
  expect(read.weeks).toEqual([{ from: MONDAY, started: 3, finished: 2, ended: 0 }])
  expect(read.finding, 'two are too few for a typical time').toBeUndefined()
})

test('VT-4 a draft counts nowhere, one that came back counts as sent, and a person has open tasks but no speed', () => {
  const draft = { definition, stays: [], row: row('x', { state: 'draft', submittedAt: MONDAY }) }
  const open = (id: string, over: Partial<BoardRow>): Performed => ({
    definition,
    stays: staysOf(definition, [submitted(MONDAY)]),
    row: row(id, { submittedAt: MONDAY, ...over }),
  })
  const read = flowPerformance(
    definition,
    [
      draft,
      open('y', { holder: 'okafor', state: 'in-progress', overdue: true }),
      open('z', { assignees: ['ana', 'okafor'] }),
      open('w', { state: 'withdrawn', doneAt: MONDAY + HOUR }),
      open('v', { state: 'draft', revisions: 1 }),
    ],
    PERIOD
  )
  expect(read.totals).toMatchObject({ started: 4, open: 2, withdrawn: 1, finished: 0 })
  expect(read.weeks[0]).toMatchObject({ started: 4, finished: 0, ended: 1 })
  expect(read.steps[1]).toMatchObject({ open: 2, overdue: 1, passes: 0, time: { count: 0 } })
  expect(read.people).toEqual([
    { id: 'ana', holds: 0, mayTake: 1 },
    { id: 'okafor', holds: 1, mayTake: 1 },
  ])
})
