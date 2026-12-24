import { expect, test } from 'vitest'
import type { BoardRow } from '../engine/board.js'
import type { FlowDefinition } from '../engine/definition.js'
import { overviewOf, periodBefore, type Reported } from '../engine/overview.js'
import type { Stay } from '../engine/stays.js'

// VT-9, VT-4, I6: the numbers over every form.

const HOUR = 3_600_000
const DAY = 24 * HOUR
const NOW = 100 * DAY
const period = { from: 80 * DAY, to: 101 * DAY }

const definition: FlowDefinition = {
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [] },
    { key: 'review', label: 'The review', targets: [], deadlineMinutes: 120 },
  ],
}

let count = 0
/** One request that waited some hours for its review and ended on a day, or is still open. */
function request(flow: string, day: number, hours: number, more: Partial<BoardRow> = {}): Reported {
  count += 1
  const from = day * DAY
  const open = more.state === 'waiting' || more.state === 'in-progress'
  const stay: Stay = {
    step: 'review',
    from,
    ...(open ? {} : { to: from + hours * HOUR, end: 'completed' as const }),
    waitingMs: hours * HOUR,
    workingMs: 0,
    choices: [],
    takeovers: 0,
  }
  const id = `i${count}`
  return {
    definition,
    stays: [stay],
    log: open
      ? []
      : [
          {
            seq: count,
            operationId: `o${count}`,
            type: 'step.completed@1',
            at: from + hours * HOUR,
            actor: 'ann',
            payload: { instanceId: id, outcome: 'approve' },
          },
        ],
    row: {
      id,
      number: id,
      flow,
      definitionVersion: 'v',
      state: 'done',
      currentStep: 'review',
      stepIndex: 2,
      stepCount: 2,
      steps: [],
      assignees: [],
      unroutable: false,
      submittedAt: from,
      overdue: false,
      revisions: 0,
      ...(open ? {} : { doneAt: from + hours * HOUR }),
      ...more,
    },
  }
}

test('VT-9 a typical time comes from every pass and not from the middles of the forms', () => {
  // Five quick requests of one form and six slow ones of another: the middle of all eleven is slow.
  const quick = [1, 1, 1, 1, 1].map((hours) => request('a', 90, hours))
  const slow = [9, 9, 9, 9, 9, 9].map((hours) => request('b', 90, hours))
  const { totals, forms, steps } = overviewOf([...quick, ...slow], period)
  expect(forms.map(({ flow, time }) => [flow, time.medianMs])).toEqual([
    ['a', HOUR],
    ['b', 9 * HOUR],
  ])
  expect(totals.time).toMatchObject({ count: 11, medianMs: 9 * HOUR })
  expect(totals.deadlines).toEqual({ passes: 11, late: 6 })
  expect(steps.map(({ flow, step, label }) => [flow, step, label])).toEqual([
    ['b', 'review', 'The review'],
    ['a', 'review', 'The review'],
  ])
})

test('VT-9 under five values there is no typical time, and such a step is not the slowest', () => {
  const few = [50, 60].map((hours) => request('few', 90, hours))
  const many = [2, 2, 2, 2, 2].map((hours) => request('many', 90, hours))
  const { forms, steps } = overviewOf([...few, ...many], period)
  expect(forms[0]?.time).toEqual({ count: 2, values: [50 * HOUR, 60 * HOUR] })
  expect(steps.map(({ flow }) => flow)).toEqual(['many', 'few'])
})

test('VT-9 the period before has its own numbers, and what is open counts now', () => {
  expect(periodBefore(period)).toEqual({ from: 59 * DAY, to: 80 * DAY })
  const report = overviewOf(
    [
      request('a', 70, 1),
      request('a', 90, 1),
      request('a', 91, 1, { result: 'rejected' }),
      request('a', 92, 1, { state: 'withdrawn' }),
      request('a', 10, 1, { state: 'in-progress', holder: 'bo', overdue: true }),
      request('a', 95, 1, { state: 'waiting', assignees: ['bo', 'cy'] }),
      // A draft that nobody sent is nobody's business (VT-4).
      request('a', 96, 1, { state: 'draft', submittedAt: undefined, doneAt: undefined }),
    ],
    period
  )
  expect(report.before).toMatchObject({ submitted: 1, completed: 1, rejected: 0 })
  expect(report.totals).toMatchObject({
    submitted: 4,
    completed: 1,
    rejected: 1,
    closed: 1,
    open: 2,
    overdue: 1,
  })
  expect(report.people).toEqual([
    { id: 'ann', open: 0, overdue: 0, mayTake: 0, decided: 3 },
    { id: 'bo', open: 1, overdue: 1, mayTake: 1, decided: 0 },
    { id: 'cy', open: 0, overdue: 0, mayTake: 1, decided: 0 },
  ])
  const sum = (key: 'submitted' | 'completed' | 'rejected') =>
    report.weeks.reduce((total, week) => total + week[key], 0)
  expect([sum('submitted'), sum('completed'), sum('rejected')]).toEqual([4, 1, 1])
  expect(report.first).toBe(10 * DAY)
  expect(report.steps[0]).toMatchObject({ timed: true, late: 0, before: { count: 1 } })
  expect(report.weeks.every((week) => new Date(week.from).getUTCDay() === 1)).toBe(true)
  expect(NOW).toBeLessThan(period.to)
})
