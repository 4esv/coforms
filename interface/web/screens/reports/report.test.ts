import { describe, expect, it } from 'vitest'
import type { PerformanceStep, Submission } from '../../../client/client.js'
import type { FormReport } from '../../data/reports.js'
import {
  binsOf,
  countChange,
  DAY,
  firstRequest,
  lateNowLine,
  lateStepLine,
  longestStep,
  medianOf,
  monthMedians,
  noCompare,
  partRows,
  periodOf,
  shareChange,
  shareOf,
  slowestPart,
  stepRows,
  submittedIn,
  timeChange,
  waitLine,
} from './report.js'

const at = (day: string): number => Date.parse(`${day}T00:00:00Z`)
const NOW = at('2026-12-24') + 10 * 3_600_000
const days = (chosen: { period: { from: number; to: number } }): string[] =>
  [chosen.period.from, chosen.period.to - DAY].map((time) =>
    new Date(time).toISOString().slice(0, 10)
  )

describe('the period of a report', () => {
  const read = (address: string) => periodOf(new URLSearchParams(address), NOW)
  it('is the last 90 days with today, against the 90 before', () => {
    const chosen = read('')
    expect(days(chosen)).toEqual(['2026-09-26', '2026-12-24'])
    expect(chosen.before.to).toBe(chosen.period.from)
    expect(chosen.period.to - chosen.period.from).toBe(chosen.before.to - chosen.before.from)
  })
  it('compares a quarter that is over with the whole one before', () => {
    const chosen = read('period=last-quarter')
    expect(days(chosen)).toEqual(['2026-07-01', '2026-09-30'])
    expect(days({ period: chosen.before })).toEqual(['2026-04-01', '2026-06-30'])
  })
  it('compares a quarter that runs with as many days of the one before', () => {
    const chosen = read('period=quarter')
    expect(days(chosen)).toEqual(['2026-10-01', '2026-12-24'])
    expect(days({ period: chosen.before })).toEqual(['2026-07-01', '2026-09-23'])
  })
  it('takes the days of the address, and falls back when they are none', () => {
    expect(days(read('period=custom&from=2026-11-01&to=2026-11-10'))).toEqual([
      '2026-11-01',
      '2026-11-10',
    ])
    expect(read('period=custom&from=2026-11-10&to=2026-11-01').key).toBe('90')
    expect(read('period=nonsense').key).toBe('90')
  })
  it('finds the quarter before in the year before', () => {
    const chosen = periodOf(new URLSearchParams('period=quarter'), at('2027-02-10'))
    expect(days({ period: chosen.before })[0]).toBe('2026-10-01')
  })
})

describe('the comparison', () => {
  it('says how many more or fewer, and nothing about nothing', () => {
    expect(countChange(4, 13)).toBe('9 fewer than before (13)')
    expect(countChange(13, 4)).toBe('9 more than before (4)')
    expect(countChange(4, 4)).toBe('the same as before')
    expect(timeChange(2 * DAY, DAY)).toBe('1 d longer than before')
    expect(timeChange(5 * DAY + 60_000 * 20, 5 * DAY)).toBe('the same as before')
    expect(shareChange(0.31, 0.32)).toBe('1 point lower than before')
  })
  it('knows when the period before has no or not all of its requests', () => {
    const before = { from: at('2026-06-28'), to: at('2026-09-26') }
    expect(noCompare(before, undefined)).toBe('none')
    expect(noCompare(before, at('2026-10-01'))).toBe('none')
    expect(noCompare(before, at('2026-08-01'))).toBe('part')
    expect(noCompare(before, at('2026-06-28'))).toBeUndefined()
  })
  it('gives no median and no share below five', () => {
    expect(medianOf([1, 2, 3, 4])).toBeUndefined()
    expect(medianOf([5, 1, 3, 2, 4])).toBe(3)
    expect(medianOf([6, 1, 3, 2, 4, 5])).toBe(3.5)
    expect(shareOf(1, 4)).toBeUndefined()
    expect(shareOf(1, 5)).toBe(0.2)
  })
})

const HOUR = 3_600_000
const step = (key: string, change: Partial<PerformanceStep> = {}): PerformanceStep => ({
  key,
  index: 2,
  form: false,
  retired: false,
  passes: 10,
  submissions: 10,
  time: { count: 10, medianMs: 3 * DAY, slowestTenthMs: 6 * DAY },
  waiting: { count: 10, medianMs: 2 * DAY, slowestTenthMs: 5 * DAY },
  working: { count: 10, medianMs: DAY, slowestTenthMs: 2 * DAY },
  sentBack: 0,
  takeovers: 0,
  late: 0,
  outcomes: [],
  open: 0,
  overdue: 0,
  ...change,
})
const part = (key: string, medianMs?: number) => ({
  key,
  passes: 6,
  time: { count: 6, ...(medianMs === undefined ? {} : { medianMs, slowestTenthMs: medianMs }) },
  late: 0,
  timed: false,
  open: 1,
  overdue: 0,
})
const performance = (
  steps: readonly PerformanceStep[],
  change: Partial<FormReport['now']> = {}
): FormReport['now'] => ({
  slug: 'travel',
  version: 1,
  versions: [{ version: 1, submissions: 10 }],
  partial: false,
  from: at('2026-09-26'),
  to: at('2026-12-25'),
  totals: {
    started: 10,
    finished: 10,
    withdrawn: 0,
    cancelled: 0,
    open: steps.reduce((sum, each) => sum + each.open, 0),
    endToEnd: { count: 10, medianMs: 5 * DAY, slowestTenthMs: 9 * DAY },
  },
  weeks: [],
  steps,
  people: [],
  ...change,
})
const form = (now: FormReport['now'], before = now): FormReport => ({
  slug: 'travel',
  title: 'Travel',
  now,
  before,
  steps: now.steps.map((each) => ({ key: each.key, label: each.key, timed: true })),
})

describe('the sentences', () => {
  it('names the place with the most overdue, and none when two are the same', () => {
    const line = (one: number, other: number): string =>
      lateNowLine(
        stepRows(
          form(
            performance([
              step('manager', { open: 9, overdue: one }),
              step('finance', { open: 9, overdue: other }),
            ])
          )
        )
      )
    expect(line(5, 2)).toBe(
      '7 of 18 open requests are overdue. The most, 5, wait at manager in Travel.'
    )
    expect(line(2, 2)).toBe('4 of 18 open requests are overdue.')
    expect(line(1, 0)).toBe('1 of 18 open requests is overdue. It waits at manager in Travel.')
    expect(line(0, 0)).toBe('All 18 open requests are within their due time.')
  })
  it('says the figure of the longest bar and of its row in the table', () => {
    const slow = { count: 10, medianMs: 3 * DAY + 2 * HOUR, slowestTenthMs: 6 * DAY }
    const steps = [step('manager'), step('procurement', { time: slow })]
    // What the server found is about a part of the step; the sentence never mixes the two.
    const finding = { step: 'manager', part: 'waiting' as const, passes: 10, ms: 2 * DAY }
    const now = performance(steps, { finding })
    expect(waitLine(form(now))).toBe(
      'procurement takes longest: a median of 3 d. A whole request takes 5 d.'
    )
    expect(longestStep(steps)?.time.medianMs).toBe(
      Math.max(...stepRows(form(now)).map((row) => row.step.time.medianMs ?? 0))
    )
  })
  it('takes no first impression for a median', () => {
    const few = { count: 3, values: [DAY, DAY, DAY] }
    expect(waitLine(form(performance([step('a', { time: few }), step('b', { time: few })])))).toBe(
      '10 requests finished in this period, too few to say what is typical.'
    )
  })
  it('names the step that is late most often', () => {
    const rows = stepRows(
      form(performance([step('manager', { late: 1 }), step('finance', { late: 6 })]))
    )
    expect(lateStepLine(rows)).toBe(
      'finance finished after its due time 6 of 10 times, more often than any other step.'
    )
  })
})

describe('the first request', () => {
  const clamped = performance([step('manager')], { from: at('2026-08-01') })
  it('is the start that the server moved', () => {
    expect(
      firstRequest([form(performance([]), clamped)], {
        from: at('2026-06-28'),
        to: at('2026-09-26'),
      })
    ).toBe(at('2026-08-01'))
  })
})

const row = (id: string, submitted: string, took: number): Submission =>
  ({
    id,
    state: 'done',
    submittedAt: at(submitted),
    doneAt: at(submitted) + took,
    revisions: 0,
  }) as unknown as Submission

describe('what a number opens', () => {
  it('counts a request that came back to its requester as submitted', () => {
    const back = { ...row('back', '2026-11-02', DAY), state: 'draft' } as Submission
    const never = { id: 'never', state: 'draft', revisions: 0 } as unknown as Submission
    const period = { from: at('2026-11-01'), to: at('2026-12-01') }
    expect(submittedIn([back, never], period).map((one) => one.id)).toEqual(['back'])
  })
})

describe('the pictures', () => {
  it('counts each request in one column, the longest too', () => {
    const rows = [0.5, 1, 3.9, 12].map((d, i) => row(String(i), '2026-11-01', d * DAY))
    const bins = binsOf(rows)
    expect(bins.map((bin) => bin.rows.length).reduce((a, b) => a + b)).toBe(4)
    expect(bins.at(-1)?.rows).toHaveLength(1)
    expect(bins.length).toBeLessThanOrEqual(13)
    expect(binsOf([])).toEqual([])
  })
  it('gives a month with fewer than five no median', () => {
    const rows = [1, 2, 3, 4, 5].map((d) => row(String(d), '2026-11-01', d * DAY))
    const months = monthMedians([...rows, row('x', '2026-12-02', DAY)], {
      from: at('2026-10-15'),
      to: at('2026-12-25'),
    })
    expect(months.map((month) => [month.count, month.medianMs])).toEqual([
      [0, undefined],
      [5, 3 * DAY],
      [1, undefined],
    ])
  })
})

describe('the parts of a step (#317, WF-6)', () => {
  it('has a row for each part, and says which one the step waits for', () => {
    const parts = [part('legal', DAY), part('finance', 2 * DAY), part('it')]
    const now = performance([step('manager'), step('review', { parts })])
    expect(partRows(stepRows(form(now))).map((row) => row.label)).toEqual([
      'review: Legal',
      'review: Finance',
      'review: It',
    ])
    expect(slowestPart(parts)).toBe('Finance takes longest, a median of 2 d')
    expect(slowestPart([part('legal', DAY), part('it')]), 'one time is no comparison').toBe(
      undefined
    )
    expect(slowestPart(undefined)).toBeUndefined()
  })
})
