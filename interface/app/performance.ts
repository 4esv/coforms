// VT-9, A4: what the performance of a form says, apart from the DOM. Pure
// functions: the server decided every number (A9), and this puts them in words
// and gives the pictures their sizes.

import type {
  FlowPerformance,
  PerformanceStep,
  PerformanceTimes,
  PerformanceWeek,
} from '../client/client.js'
import { stepName } from './submissions.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** From this many values on, one in ten is one or more of them. */
const TENTHS_FROM = 10

/** The periods the page offers. The server starts at the first submission when that is later. */
export const PERIODS = [
  { key: '4', label: 'Last 4 weeks', days: 28 },
  { key: '12', label: 'Last 12 weeks', days: 84 },
  { key: '52', label: 'Last year', days: 364 },
  { key: 'all', label: 'All time', days: undefined },
] as const
export type PeriodKey = (typeof PERIODS)[number]['key']

/** What the URL of the page holds beside the form. */
export type Shown = { readonly period: PeriodKey; readonly version?: number }

export function shownOf(params: URLSearchParams): Shown {
  const period = PERIODS.find((entry) => entry.key === params.get('period'))?.key ?? '12'
  const version = Number(params.get('version') ?? Number.NaN)
  return Number.isInteger(version) && version > 0 ? { period, version } : { period }
}

/** The first day of a period as the API takes it. */
export function firstDay(period: PeriodKey, now: number): string {
  const days = PERIODS.find((entry) => entry.key === period)?.days
  return days === undefined ? '2000-01-01' : dayText(now - (days - 1) * DAY)
}

/** A day in UTC, as the API writes it. */
export function dayText(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

/** A length of time a person can compare: "40 minutes", "19 hours", "2.4 days". */
export function span(ms: number): string {
  if (ms < MINUTE) return 'under a minute'
  const [amount, unit] = parts(ms)
  return `${amount} ${unit}${amount === 1 ? '' : 's'}`
}

function parts(ms: number): readonly [number, string] {
  if (ms < 90 * MINUTE) return [Math.round(ms / MINUTE), 'minute']
  if (ms < 2 * DAY) return [Math.round(ms / HOUR), 'hour']
  const days = ms / DAY
  return [days < 30 ? Math.round(days * 10) / 10 : Math.round(days), 'day']
}

/** Several lengths of time as one phrase: "5 hours, 2 and 2.3 days". */
export function spans(values: readonly number[]): string {
  const words = values.map(span)
  // A unit that the next one repeats is said once.
  const short = words.map((word, at) => {
    const unit = (text: string | undefined): string =>
      text?.split(' ').at(-1)?.replace(/s$/, '') ?? ''
    return unit(words[at + 1]) === unit(word) && /^\d/.test(word)
      ? (word.split(' ')[0] ?? '')
      : word
  })
  return short.length < 2
    ? (short[0] ?? '')
    : `${short.slice(0, -1).join(', ')} and ${short.at(-1)}`
}

/** The finding of the page in one sentence (VT-9). */
export function findingLine(read: FlowPerformance): string {
  const { finding, totals, steps } = read
  if (steps.length === 1) return 'This form has one step, so it is done as soon as it is sent.'
  if (finding === undefined) {
    return totals.finished === 0
      ? 'Nothing finished in this period yet.'
      : `${totals.finished} finished in this period: too few to say what is typical.`
  }
  const name = stepName(finding.step)
  const waits = finding.part === 'waiting'
  if (finding.ms === undefined) {
    const went = finding.passes === 1 ? 'only one submission went' : `only ${finding.passes} went`
    return waits
      ? `Submissions seem to wait longest for ${name}, but ${went} through it so far.`
      : `${name} seems to take the most work, but ${went} through it so far.`
  }
  const start = waits ? `Submissions wait longest for ${name}` : `${name} takes the most work`
  if (finding.ofMs === undefined) return `${start}: typically ${span(finding.ms)}.`
  const [whole, unit] = parts(finding.ofMs)
  // "2 days of the typical 4": the same unit is said once.
  const of = parts(finding.ms)[1] === unit ? String(whole) : span(finding.ofMs)
  return `${start}: ${span(finding.ms)} of the typical ${of}.`
}

/** The numbers of the period, each with its words. */
export function periodFacts(
  read: FlowPerformance
): readonly { readonly value: string; readonly label: string }[] {
  const { totals } = read
  const { endToEnd } = totals
  const facts = [
    { value: String(totals.started), label: 'sent' },
    { value: String(totals.finished), label: 'finished' },
  ]
  if (totals.withdrawn > 0) facts.push({ value: String(totals.withdrawn), label: 'withdrawn' })
  if (totals.cancelled > 0) facts.push({ value: String(totals.cancelled), label: 'cancelled' })
  if (read.steps.length < 2 || endToEnd.count === 0) return facts
  if (endToEnd.medianMs === undefined) {
    facts.push({ value: spans(endToEnd.values ?? []), label: 'from sent to done' })
    return facts
  }
  facts.push({ value: span(endToEnd.medianMs), label: 'from sent to done, typically' })
  facts.push(slowestOf(endToEnd))
  return facts
}

function slowestOf(times: PerformanceTimes): { readonly value: string; readonly label: string } {
  const value = span(times.slowestTenthMs ?? 0)
  return times.count < TENTHS_FROM
    ? { value, label: 'for the slowest' }
    : { value, label: 'or more for one in ten' }
}

/** The time of a step in words: typical and slowest, or the few values there are. */
export function timeLine(step: PerformanceStep): string {
  const { time } = step
  if (time.count === 0) return 'Nothing went through in this period'
  if (time.medianMs === undefined) return `So far ${spans(time.values ?? [])}`
  const slowest = slowestOf(time)
  return `Typically ${span(time.medianMs)}, ${slowest.value} ${slowest.label}`
}

/** How a typical pass splits, or undefined when there are too few to say. */
export function splitLine(step: PerformanceStep): string | undefined {
  const { waiting, working } = step
  if (step.form || waiting.medianMs === undefined || working.medianMs === undefined)
    return undefined
  return `Waits ${span(waiting.medianMs)}, worked on for ${span(working.medianMs)}`
}

/** What else happened at a step, each as a short phrase. */
export function stepFacts(step: PerformanceStep): readonly string[] {
  const facts = [step.form ? `${step.passes} sent again` : `${step.passes} went through`]
  if (step.sentBack > 0) facts.push(`${step.sentBack} sent back`)
  if (step.late > 0) facts.push(`${step.late} after the due time`)
  if (step.takeovers > 0) facts.push(`${step.takeovers} taken over`)
  if (step.open > 0) facts.push(`${step.open} there now`)
  return facts
}

/** One step in the bar of the route. */
export type Segment = {
  readonly key: string
  readonly index: number
  readonly ms: number
  /** The part of it, from 0 to 1, that nobody had the task. */
  readonly waitingShare: number
  /** Whether few passes made it, so its size is only a first impression. */
  readonly few: boolean
}

/** The steps of the route with the time of the pass in the middle (VT-9), the form aside. */
export function segmentsOf(steps: readonly PerformanceStep[]): readonly Segment[] {
  return steps.flatMap((step) => {
    if (step.form || step.passes === 0) return []
    const waiting = middleOf(step.waiting)
    const both = waiting + middleOf(step.working)
    return [
      {
        key: step.key,
        index: step.index,
        ms: middleOf(step.time),
        waitingShare: both === 0 ? 1 : waiting / both,
        few: step.time.medianMs === undefined,
      },
    ]
  })
}

function middleOf(times: PerformanceTimes): number {
  if (times.medianMs !== undefined) return times.medianMs
  const values = times.values ?? []
  const half = values.length / 2
  const upper = values[Math.floor(half)] ?? 0
  return Number.isInteger(half) ? ((values[half - 1] ?? upper) + upper) / 2 : upper
}

const STEPS = [HOUR, 2 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 5 * DAY, 10 * DAY, 20 * DAY]

/** Round marks on a scale of time from zero, about five of them. The last one leaves room for its label. */
export function timeTicks(
  total: number
): readonly { readonly at: number; readonly label: string }[] {
  const small = [MINUTE, 5 * MINUTE, 15 * MINUTE, 30 * MINUTE]
  const every =
    [...small, ...STEPS].find((step) => total / step <= 5) ??
    Math.ceil(total / (5 * 50 * DAY)) * 50 * DAY
  const ticks = [{ at: 0, label: '0' }]
  for (let at = every; at <= total * 0.88; at += every) {
    // Whole days say more than 48 hours on a scale that counts in days.
    const label =
      every % DAY === 0
        ? `${at / DAY} ${at === DAY ? 'day' : 'days'}`
        : at < HOUR
          ? span(at)
          : `${at / HOUR} h`
    ticks.push({ at, label })
  }
  return ticks
}

/** The top of the scale of a chart of counts, and the marks below it: whole numbers only. */
export function countScale(most: number): readonly number[] {
  const every = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].find((step) => most / step <= 4) ?? 5000
  const top = Math.max(1, Math.ceil(most / every)) * every
  return Array.from({ length: top / every + 1 }, (_, at) => at * every)
}

/** The first day of a week, short: "2 Nov". */
export function weekLabel(week: PerformanceWeek, locale?: string): string {
  return new Date(week.from).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
}
