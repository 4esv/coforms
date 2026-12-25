// What a report says, apart from React: the periods, the figures with their
// comparison, and the sentences. The server decided every count (A9, VT-9);
// the lists behind the counts come from the requests that the reader may open.

import type {
  PartPerformance,
  PerformanceStep,
  PerformanceTimes,
  Report,
  ReportTotals,
  Submission,
} from '../../../client/client.js'
import type { FormReport, Period, StepFacts } from '../../data/reports.js'
import { partName } from '../../lib/parts.js'
import { count, dateLocale, duration, humanize, outcomePast } from '../../lib/words.js'

export const DAY = 86_400_000
const HOUR = 3_600_000

/** From this many values on, a median says something (engine/performance.ts). */
export const FEWEST = 5

/* ---- Periods -------------------------------------------------------------- */

export const PERIODS = [
  { value: '30', label: 'Last 30 days' },
  { value: '90', label: 'Last 90 days' },
  { value: '365', label: 'Last 12 months' },
  { value: 'quarter', label: 'This quarter' },
  { value: 'last-quarter', label: 'Last quarter' },
  { value: 'custom', label: 'Custom' },
] as const
export type PeriodKey = (typeof PERIODS)[number]['value']

export interface Chosen {
  readonly key: PeriodKey
  readonly period: Period
  readonly before: Period
}

const startOfDay = (at: number): number => Math.floor(at / DAY) * DAY
const quarterStart = (at: number, back = 0): number => {
  const date = new Date(at)
  return Date.UTC(date.getUTCFullYear(), (Math.floor(date.getUTCMonth() / 3) - back) * 3, 1)
}
const dayOf = (text: string | null): number | undefined => {
  if (text === null || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return undefined
  const at = Date.parse(`${text}T00:00:00Z`)
  return Number.isNaN(at) ? undefined : at
}
export const dayText = (at: number): string => new Date(at).toISOString().slice(0, 10)

/** The period that the address names, and the one to compare it with. Days in UTC. */
export function periodOf(search: URLSearchParams, now: number): Chosen {
  const tomorrow = startOfDay(now) + DAY
  const key = PERIODS.find((entry) => entry.value === search.get('period'))?.value ?? '90'
  const rolling = (days: number): Chosen => {
    const from = tomorrow - days * DAY
    return {
      key: key === 'custom' ? '90' : key,
      period: { from, to: tomorrow },
      before: { from: from - days * DAY, to: from },
    }
  }
  if (key === 'custom') {
    const [from, last] = [dayOf(search.get('from')), dayOf(search.get('to'))]
    if (from === undefined || last === undefined || last < from) return rolling(90)
    const to = last + DAY
    return { key, period: { from, to }, before: { from: from - (to - from), to: from } }
  }
  if (key === 'last-quarter') {
    const to = quarterStart(now)
    const from = quarterStart(now, 1)
    return { key, period: { from, to }, before: { from: quarterStart(now, 2), to: from } }
  }
  if (key === 'quarter') {
    // A quarter that still runs is compared with as many days of the one before.
    const from = quarterStart(now)
    const start = quarterStart(now, 1)
    return {
      key,
      period: { from, to: tomorrow },
      before: { from: start, to: Math.min(from, start + (tomorrow - from)) },
    }
  }
  return rolling(Number(key))
}

/** "26 Sep to 24 Dec", with the years when they are not this one. */
export function periodWords(period: Period, now: number): string {
  const last = period.to - DAY
  const thisYear = new Date(now).getUTCFullYear()
  const years = [period.from, last].some((at) => new Date(at).getUTCFullYear() !== thisYear)
  const words = (at: number): string =>
    new Date(at).toLocaleDateString(dateLocale(), {
      day: 'numeric',
      month: 'short',
      timeZone: 'UTC',
      ...(years ? { year: 'numeric' } : {}),
    })
  return period.from === last ? words(last) : `${words(period.from)} to ${words(last)}`
}

/* ---- Requests of a period --------------------------------------------------- */

const within = (at: number | undefined, period: Period): boolean =>
  at !== undefined && at >= period.from && at < period.to

export const submittedIn = (rows: readonly Submission[], period: Period): readonly Submission[] =>
  rows.filter((row) => within(row.submittedAt, period))

/** The requests that went to their end in the period, rejected ones too; not the withdrawn. */
export const finishedIn = (rows: readonly Submission[], period: Period): readonly Submission[] =>
  rows.filter((row) => row.state === 'done' && within(row.doneAt, period))

export const wasReturned = (row: Submission): boolean => row.revisions > 0
export const wasRejected = (row: Submission): boolean => row.result === 'rejected'
export const isOpen = (row: Submission): boolean =>
  row.state === 'waiting' || row.state === 'in-progress'

/** From the submission to the end. */
export const tookMs = (row: Submission): number => (row.doneAt ?? 0) - (row.submittedAt ?? 0)

/** The median, as the server takes it; undefined below five values. */
export function medianOf(values: readonly number[]): number | undefined {
  if (values.length < FEWEST) return undefined
  const sorted = [...values].sort((a, b) => a - b)
  const half = Math.floor(sorted.length / 2)
  const upper = sorted[half] ?? 0
  return sorted.length % 2 === 1 ? upper : ((sorted[half - 1] ?? 0) + upper) / 2
}

/* ---- Comparison ----------------------------------------------------------- */

/** Why the period before cannot be compared, or undefined when it can. */
export function noCompare(before: Period, first: number | undefined): 'none' | 'part' | undefined {
  if (first === undefined || first >= before.to) return 'none'
  return first >= before.from + 7 * DAY ? 'part' : undefined
}

/** The first request that a form ever had, as far as the numbers show it. */
export function firstRequest(forms: readonly FormReport[], before: Period): number | undefined {
  // The server starts a period at the first request when that is later.
  const starts = forms.map((form) =>
    form.before.from > before.from
      ? form.before.from
      : hasAny(form.before)
        ? before.from
        : form.now.from
  )
  return starts.length === 0 ? undefined : Math.min(...starts)
}

const hasAny = (read: FormReport['now']): boolean =>
  read.totals.started + read.totals.finished + read.totals.withdrawn + read.totals.cancelled > 0

/** "9 fewer than before (13)", "the same as before". */
export const countChange = (now: number, before: number): string =>
  now === before
    ? 'the same as before'
    : `${Math.abs(now - before).toLocaleString()} ${now > before ? 'more' : 'fewer'} than before (${before.toLocaleString()})`

/** "1 d 4 h longer than before". From an hour on, whole hours say enough. */
export function timeChange(now: number, before: number): string {
  const apart = Math.abs(now - before)
  // Less than an hour in a time of days is no change that anybody notices.
  if (apart < 60_000 || (apart < HOUR && before > DAY)) return 'the same as before'
  const about = apart < HOUR ? apart : Math.round(apart / HOUR) * HOUR
  return `${duration(about)} ${now > before ? 'longer' : 'shorter'} than before`
}

/** "3 points higher than before", for two shares. */
export function shareChange(now: number, before: number): string {
  const points = Math.round(now * 100) - Math.round(before * 100)
  if (points === 0) return 'the same as before'
  return `${Math.abs(points)} ${Math.abs(points) === 1 ? 'point' : 'points'} ${points > 0 ? 'higher' : 'lower'} than before`
}

export const percent = (share: number): string => `${Math.round(share * 100)}%`

/** A part of a whole; undefined below five, where a percentage claims too much. */
export const shareOf = (part: number, whole: number): number | undefined =>
  whole < FEWEST ? undefined : part / whole

/* ---- Steps ----------------------------------------------------------------- */

/** What every report knows of a step. */
export type StepNumbers = Pick<
  PerformanceStep,
  'key' | 'form' | 'passes' | 'time' | 'waiting' | 'late' | 'open' | 'overdue' | 'parts'
>

/** One step of one form over the period, with the same step before. */
export interface StepRow<S extends StepNumbers = PerformanceStep> {
  readonly id: string
  readonly slug: string
  readonly form: string
  readonly label: string
  readonly step: S
  readonly before: Pick<PerformanceStep, 'time'> | undefined
  /** The definition gives it a due time, so "late" means something. */
  readonly timed: boolean
}

export const nameOfStep = (key: string, steps: readonly StepFacts[]): string =>
  steps.find((step) => step.key === key)?.label ?? humanize(key)

export function stepRows(form: FormReport): readonly StepRow[] {
  return form.now.steps.map((step) => ({
    id: `${form.slug}/${step.key}`,
    slug: form.slug,
    form: form.title,
    label: step.form ? 'Changes by the requester' : nameOfStep(step.key, form.steps),
    step,
    before: form.before.steps.find((entry) => entry.key === step.key),
    timed: form.steps.find((entry) => entry.key === step.key)?.timed ?? step.late > 0,
  }))
}

/** The steps of every form, from the one read over them. */
export const stepsOfAll = (report: Report): readonly StepRow<StepNumbers>[] =>
  report.steps.map((step) => ({
    id: `${step.flowSlug}/${step.step}`,
    slug: step.flowSlug,
    form: step.flowTitle,
    label: step.label ?? humanize(step.step),
    step: { ...step, key: step.step, form: false },
    before: { time: step.before },
    timed: step.timed,
  }))

/** One part of one step over the period (WF-6, VT-9). */
export interface PartRow {
  readonly id: string
  /** "Reviews: Finance". */
  readonly label: string
  readonly part: PartPerformance
}

/** The parts of the steps that have any, in the order of the form. */
export const partRows = (steps: readonly StepRow[]): readonly PartRow[] =>
  steps.flatMap(({ id, label, step }) =>
    (step.parts ?? []).map((part) => ({
      id: `${id}/${part.key}`,
      label: `${label}: ${partName(part)}`,
      part,
    }))
  )

/** The part that a step waits for longest: "Finance takes longest, a median of 2 d". */
export function slowestPart(parts: readonly PartPerformance[] | undefined): string | undefined {
  const [slowest, next] = [...(parts ?? [])]
    .filter((part) => part.time.medianMs !== undefined)
    .sort((a, b) => (b.time.medianMs ?? 0) - (a.time.medianMs ?? 0))
  if (slowest?.time.medianMs === undefined || next === undefined) return undefined
  return `${partName(slowest)} takes longest, a median of ${duration(slowest.time.medianMs)}`
}

/** The steps that kept their due time, as a share; undefined below five. */
export function onTimeOf({ deadlines }: Pick<ReportTotals, 'deadlines'>): number | undefined {
  const late = shareOf(deadlines.late, deadlines.passes)
  return late === undefined ? undefined : 1 - late
}

export const totalOf = (
  rows: readonly StepRow<StepNumbers>[],
  of: 'overdue' | 'open' | 'late'
): number => rows.reduce((sum, row) => sum + row.step[of], 0)

/** The time in the middle: the median, or nothing below five values. */
export const middle = (times: PerformanceTimes): number | undefined => times.medianMs

/** The values themselves, where there are too few for a median: "2 h, 1 d 3 h". */
export const fewWords = (times: PerformanceTimes): string =>
  (times.values ?? []).map(duration).join(', ')

/** "Approved 82, Returned for changes 9". */
export const outcomeWord = (outcome: string): string =>
  outcomePast(outcome).startsWith('Chose') ? humanize(outcome) : outcomePast(outcome)

export const outcomesLine = (step: PerformanceStep): string =>
  step.outcomes.map((entry) => `${outcomeWord(entry.outcome)} ${entry.count}`).join(', ')

/* ---- Sentences -------------------------------------------------------------- */

/** Where the requests of all forms are late now. */
export function lateNowLine(rows: readonly StepRow<StepNumbers>[]): string {
  const overdue = totalOf(rows, 'overdue')
  const open = totalOf(rows, 'open')
  if (open === 0) return 'No request is open now.'
  if (overdue === 0) {
    return open === 1
      ? 'The one open request is within its due time.'
      : `All ${open.toLocaleString()} open requests are within their due time.`
  }
  const start = `${overdue.toLocaleString()} of ${count(open, 'open request')} ${overdue === 1 ? 'is' : 'are'} overdue.`
  const [most, next] = [...rows].sort((a, b) => b.step.overdue - a.step.overdue)
  if (most === undefined || overdue === 1) {
    return most === undefined ? start : `${start} It waits at ${placeOf(most)}.`
  }
  // Two places with the same number: neither is "most".
  if (next !== undefined && next.step.overdue === most.step.overdue) return start
  return `${start} The most, ${most.step.overdue}, wait at ${placeOf(most)}.`
}

const placeOf = (row: StepRow<StepNumbers>): string => `${row.label} in ${row.form}`

/** The step with the longest median: the longest bar of "Time by step" and the same figure. */
export function longestStep(steps: readonly PerformanceStep[]): PerformanceStep | undefined {
  return steps
    .filter((step) => !step.form && step.time.medianMs !== undefined)
    .sort((a, b) => (b.time.medianMs ?? 0) - (a.time.medianMs ?? 0))[0]
}

/** Where the time of one form goes (VT-9), in the figures of the chart below it. */
export function waitLine(form: FormReport): string {
  const { totals, steps } = form.now
  if (steps.length === 1)
    return 'This form has one step, so a request is done when it is submitted.'
  const longest = longestStep(steps)
  if (longest?.time.medianMs === undefined) {
    return totals.finished === 0
      ? 'No request finished in this period.'
      : `${count(totals.finished, 'request')} finished in this period, too few to say what is typical.`
  }
  const ms = longest.time.medianMs
  const whole = totals.endToEnd.medianMs
  const start = `${nameOfStep(longest.key, form.steps)} takes longest: a median of ${duration(ms)}`
  return whole === undefined || whole <= ms
    ? `${start}.`
    : `${start}. A whole request takes ${duration(whole)}.`
}

/** Where the requests of one form are late now. */
export function lateHereLine(rows: readonly StepRow[]): string | undefined {
  const overdue = totalOf(rows, 'overdue')
  if (overdue === 0) return undefined
  const [most] = [...rows].sort((a, b) => b.step.overdue - a.step.overdue)
  if (most === undefined) return undefined
  const { step, label } = most
  return step.overdue === overdue
    ? `${count(overdue, 'request')} ${overdue === 1 ? 'is' : 'are'} overdue now, ${overdue === 1 ? '' : 'all '}at ${label}.`
    : `${count(overdue, 'request')} are overdue now, ${step.overdue} of them at ${label}.`
}

/** Which step finishes after its due time most often. */
export function lateStepLine(rows: readonly StepRow[]): string | undefined {
  const [most, next] = rows
    .filter((row) => row.timed && row.step.late > 0)
    .sort((a, b) => b.step.late - a.step.late)
  if (most === undefined) return undefined
  const { late, passes } = most.step
  const start = `${most.label} finished after its due time ${late} of ${count(passes, 'time')}`
  return next === undefined
    ? `${start}. No other step did.`
    : next.step.late === late
      ? `${start}, as often as ${next.label}.`
      : `${start}, more often than any other step.`
}

/* ---- Pictures --------------------------------------------------------------- */

const WIDTHS = [HOUR, 2 * HOUR, 4 * HOUR, 12 * HOUR, DAY, 2 * DAY, 4 * DAY, 7 * DAY, 14 * DAY]

export interface Bin {
  readonly from: number
  readonly to: number
  readonly rows: readonly Submission[]
}

/** The requests by how long they took, in about ten equal steps of round times. */
export function binsOf(rows: readonly Submission[]): readonly Bin[] {
  const most = Math.max(0, ...rows.map(tookMs))
  if (rows.length === 0) return []
  const wide =
    WIDTHS.find((width) => most / width <= 12) ?? Math.ceil(most / (12 * 30 * DAY)) * 30 * DAY
  const bins = Array.from({ length: Math.floor(most / wide) + 1 }, (_, at) => ({
    from: at * wide,
    to: (at + 1) * wide,
    rows: [] as Submission[],
  }))
  for (const row of rows) bins[Math.floor(tookMs(row) / wide)]?.rows.push(row)
  return bins
}

export interface MonthMedian extends Period {
  readonly count: number
  readonly medianMs: number | undefined
}

/** The median of each calendar month in the period; none for a month with too few. */
export function monthMedians(rows: readonly Submission[], period: Period): readonly MonthMedian[] {
  const months: MonthMedian[] = []
  let from = period.from
  while (from < period.to) {
    const date = new Date(from)
    const to = Math.min(period.to, Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))
    const here = finishedIn(rows, { from, to }).map(tookMs)
    months.push({ from, to, count: here.length, medianMs: medianOf(here) })
    from = to
  }
  return months
}
