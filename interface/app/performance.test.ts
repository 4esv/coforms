import { expect, test } from 'vitest'
import type { FlowPerformance, PerformanceStep } from '../client/client.js'
import {
  countScale,
  findingLine,
  firstDay,
  periodFacts,
  segmentsOf,
  shownOf,
  span,
  spans,
  splitLine,
  timeLine,
  timeTicks,
} from './performance.js'

// VT-9: the words and the sizes of the page, from numbers the server made.

const HOUR = 3_600_000
const DAY = 24 * HOUR

const step = (key: string, over: Partial<PerformanceStep> = {}): PerformanceStep => ({
  key,
  index: 2,
  form: false,
  retired: false,
  passes: 6,
  submissions: 6,
  time: { count: 6, medianMs: 2 * DAY, slowestTenthMs: 5 * DAY },
  waiting: { count: 6, medianMs: 1.5 * DAY, slowestTenthMs: 4 * DAY },
  working: { count: 6, medianMs: 0.5 * DAY, slowestTenthMs: DAY },
  sentBack: 0,
  takeovers: 0,
  late: 0,
  outcomes: [],
  open: 0,
  overdue: 0,
  ...over,
})
const read: FlowPerformance = {
  slug: 'travel',
  version: 1,
  versions: [],
  from: 0,
  to: DAY,
  totals: {
    started: 8,
    finished: 6,
    withdrawn: 1,
    cancelled: 0,
    open: 1,
    endToEnd: { count: 6, medianMs: 4 * DAY, slowestTenthMs: 9 * DAY },
  },
  weeks: [],
  steps: [step('request', { form: true, index: 1 }), step('finance')],
  people: [],
  finding: { step: 'finance', part: 'waiting', passes: 6, ms: 2 * DAY, ofMs: 4 * DAY },
}

test('VT-9 the first sentence says the finding, and no more than the numbers allow', () => {
  expect(findingLine(read)).toBe('Submissions wait longest for Finance: 2 days of the typical 4.')
  const found = (finding: FlowPerformance['finding']) => findingLine({ ...read, finding })
  expect(found({ step: 'finance', part: 'working', passes: 6, ms: 5 * HOUR })).toBe(
    'Finance takes the most work: typically 5 hours.'
  )
  expect(found({ step: 'finance', part: 'waiting', passes: 3 })).toBe(
    'Submissions seem to wait longest for Finance, but only 3 went through it so far.'
  )
  expect(found(undefined)).toBe('6 finished in this period: too few to say what is typical.')
  expect(findingLine({ ...read, steps: read.steps.slice(0, 1) })).toContain('one step')
})

test('VT-9 lengths of time are short and comparable', () => {
  expect([20_000, 40 * 60_000, 19 * HOUR, 2.44 * DAY, 12.2 * DAY].map(span)).toEqual([
    'under a minute',
    '40 minutes',
    '19 hours',
    '2.4 days',
    '12 days',
  ])
  expect(spans([5 * HOUR, 2 * DAY, 2.3 * DAY])).toBe('5 hours, 2 and 2.3 days')
  expect(spans([HOUR * 3])).toBe('3 hours')
})

test('VT-9 a few passes show as they are, and only five say typically', () => {
  expect(timeLine(step('finance'))).toBe('Typically 2 days, 5 days for the slowest')
  expect(timeLine(step('finance', { time: { count: 2, values: [HOUR * 3, HOUR * 9] } }))).toBe(
    'So far 3 and 9 hours'
  )
  expect(timeLine(step('finance', { time: { count: 0 } }))).toContain('Nothing')
  expect(splitLine(step('finance'))).toBe('Waits 36 hours, worked on for 12 hours')
  expect(periodFacts(read).map((fact) => `${fact.value} ${fact.label}`)).toEqual([
    '8 sent',
    '6 finished',
    '1 withdrawn',
    '4 days from sent to done, typically',
    '9 days for the slowest',
  ])
})

test('VT-9 a segment is as long as the middle pass, split by who had the task', () => {
  const few = step('chair', {
    index: 3,
    passes: 2,
    time: { count: 2, values: [HOUR, 3 * HOUR] },
    waiting: { count: 2, values: [HOUR, 3 * HOUR] },
    working: { count: 2, values: [0, 0] },
  })
  expect(segmentsOf([...read.steps, few, step('last', { passes: 0 })])).toEqual([
    { key: 'finance', index: 2, ms: 2 * DAY, waitingShare: 0.75, few: false },
    { key: 'chair', index: 3, ms: 2 * HOUR, waitingShare: 1, few: true },
  ])
})

test('VT-9 the marks of a scale are round and few', () => {
  expect(timeTicks(10 * HOUR).map((tick) => tick.label)).toEqual([
    '0',
    '2 h',
    '4 h',
    '6 h',
    '8 h',
    '10 h',
  ])
  expect(timeTicks(2.6 * DAY).map((tick) => tick.label)).toEqual(['0', '1 day', '2 days'])
  expect(timeTicks(4 * DAY).map((tick) => tick.label)).toEqual([
    '0',
    '1 day',
    '2 days',
    '3 days',
    '4 days',
  ])
  expect(timeTicks(400 * DAY).length).toBeLessThanOrEqual(6)
  expect(countScale(3)).toEqual([0, 1, 2, 3])
  expect(countScale(0)).toEqual([0, 1])
  expect(countScale(17)).toEqual([0, 5, 10, 15, 20])
})

test('VT-9 the URL holds the period and the version', () => {
  expect(shownOf(new URLSearchParams('period=4&version=2'))).toEqual({ period: '4', version: 2 })
  expect(shownOf(new URLSearchParams('period=x&version=x'))).toEqual({ period: '12' })
  expect(firstDay('4', Date.UTC(2026, 11, 24, 15))).toBe('2026-11-27')
})
