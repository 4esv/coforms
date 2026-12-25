// VT-9, VT-7, VT-4, I4, I6, I8: how the work of all forms goes, over a period
// and against the period before it. The caller authorizes the submissions; this
// module only counts.
//
// A typical time comes from every pass itself and never from the typical times
// of the forms: the middle of ten middles is the middle of nothing. Under five
// values there is no typical time, and the values stand for themselves
// (performance.ts).

import { STEP_COMPLETED } from './action.js'
import { type BoardRow, matchesFilter } from './board.js'
import { STEP_DECIDED } from './decide.js'
import type { FlowStep } from './definition.js'
import type { ActorId, Log } from './operation.js'
import { partsOf } from './parts.js'
import {
  type PartPerformance,
  type Performed,
  type Period,
  partsPerformance,
  type Times,
  timesOf,
  weekOf,
} from './performance.js'
import { STEP_SENT_BACK } from './sendBack.js'
import { isLate } from './stays.js'
import { REJECTED } from './transitions.js'
import { standingEvents } from './undo.js'

/** One submission with its own events, for who decided (I4). */
export type Reported = Performed & { readonly log: Log }

/** What happened in a period. */
export type Figures = {
  /** First sent in the period. */
  readonly submitted: number
  /** Finished in the period and not rejected. */
  readonly completed: number
  readonly rejected: number
  /** Withdrawn or cancelled in the period. */
  readonly closed: number
  /** The submissions that a step sent back in the period. */
  readonly returned: number
  /** From the first submit to the end, of what finished in the period, rejected or not. */
  readonly time: Times
  /** The passes with a deadline that finished in the period, and those that finished after it. */
  readonly deadlines: { readonly passes: number; readonly late: number }
}

/** What is open now, whatever the period. */
export type OpenNow = { readonly open: number; readonly overdue: number }

export type OverviewStep = OpenNow & {
  readonly flow: string
  readonly step: string
  readonly label?: string
  readonly passes: number
  readonly time: Times
  /** The part of it before somebody took the task. */
  readonly waiting: Times
  /** The same as `time` in the period before. */
  readonly before: Times
  /** The passes that finished in the period after the deadline of the step. */
  readonly late: number
  /** Whether the step has a deadline, so that late means something. */
  readonly timed: boolean
  /** The parts of the step side by side (WF-6); absent without parts. */
  readonly parts?: readonly PartPerformance[]
}

export type OverviewPerson = OpenNow & {
  readonly id: ActorId
  /** The tasks that wait for the person or for somebody else who may take them. */
  readonly mayTake: number
  readonly decided: number
}

export type Overview = {
  readonly totals: Figures & OpenNow
  readonly before: Figures
  readonly forms: readonly (Figures & OpenNow & { readonly flow: string })[]
  readonly weeks: readonly {
    readonly from: number
    readonly submitted: number
    readonly completed: number
    readonly rejected: number
  }[]
  readonly steps: readonly OverviewStep[]
  readonly people: readonly OverviewPerson[]
  /** When the first of the submissions was sent, so that a reader knows what a comparison covers. */
  readonly first?: number
}

const MINUTE_MS = 60_000
const WEEK_MS = 7 * 24 * 60 * MINUTE_MS

/** The period of the same length that ends where this one starts. */
export function periodBefore({ from, to }: Period): Period {
  return { from: from - (to - from), to: from }
}

const inside =
  ({ from, to }: Period) =>
  (at: number | undefined): at is number =>
    at !== undefined && at >= from && at < to

/** The overview of some submissions. A draft that was never sent counts nowhere (VT-4). */
export function overviewOf(
  submissions: readonly Reported[],
  period: Period,
  previous: Period = periodBefore(period)
): Overview {
  const sent = submissions.filter(({ row }) => row.submittedAt !== undefined)
  const byFlow = new Map<string, Reported[]>()
  for (const one of sent) {
    const held = byFlow.get(one.row.flow)
    if (held === undefined) byFlow.set(one.row.flow, [one])
    else held.push(one)
  }
  return {
    totals: { ...figuresOf(sent, period), ...openNow(sent.map(({ row }) => row)) },
    before: figuresOf(sent, previous),
    forms: [...byFlow].map(([flow, own]) => ({
      flow,
      ...figuresOf(own, period),
      ...openNow(own.map(({ row }) => row)),
    })),
    weeks: weeksOf(sent, period),
    steps: stepsOf(byFlow, period, previous),
    people: peopleOf(sent, period),
    ...(sent.length === 0
      ? {}
      : { first: Math.min(...sent.map(({ row }) => row.submittedAt ?? Number.POSITIVE_INFINITY)) }),
  }
}

function figuresOf(submissions: readonly Reported[], period: Period): Figures {
  const within = inside(period)
  const ended = submissions.filter(({ row }) => within(row.doneAt))
  const done = ended.filter(({ row }) => row.state === 'done')
  const rejected = done.filter(({ row }) => row.result === REJECTED).length
  let passes = 0
  let late = 0
  let returned = 0
  for (const { stays, definition } of submissions) {
    if (stays.some((stay) => stay.end === 'sent-back' && within(stay.to))) returned += 1
    for (const stay of stays) {
      if (stay.end === 'closed' || !within(stay.to)) continue
      const step = definition.steps.find((one) => one.key === stay.step)
      const verdict = isLate(step, stay)
      if (verdict === undefined) continue
      passes += 1
      if (verdict) late += 1
    }
  }
  return {
    submitted: submissions.filter(({ row }) => within(row.submittedAt)).length,
    completed: done.length - rejected,
    rejected,
    closed: ended.length - done.length,
    returned,
    time: timesOf(done.map(({ row }) => (row.doneAt ?? 0) - (row.submittedAt ?? 0))),
    deadlines: { passes, late },
  }
}

function openNow(rows: readonly BoardRow[]): OpenNow {
  return {
    open: rows.filter((row) => matchesFilter(row, 'waiting')).length,
    overdue: rows.filter((row) => row.overdue).length,
  }
}

function weeksOf(submissions: readonly Reported[], period: Period): Overview['weeks'] {
  const within = inside(period)
  const count = (times: readonly (number | undefined)[], from: number): number =>
    times.filter((at) => within(at) && weekOf(at) === from).length
  const submitted = submissions.map(({ row }) => row.submittedAt)
  const endedAs = (rejected: boolean) =>
    submissions.map(({ row }) =>
      row.state === 'done' && (row.result === REJECTED) === rejected ? row.doneAt : undefined
    )
  const [completed, refused] = [endedAs(false), endedAs(true)]
  const weeks: Overview['weeks'][number][] = []
  for (let from = weekOf(period.from); from < period.to; from += WEEK_MS) {
    weeks.push({
      from,
      submitted: count(submitted, from),
      completed: count(completed, from),
      rejected: count(refused, from),
    })
  }
  return weeks
}

/** Every step of the forms with its passes in the period, the ones that take longest first. */
function stepsOf(
  byFlow: ReadonlyMap<string, readonly Reported[]>,
  period: Period,
  previous: Period
): readonly OverviewStep[] {
  const [within, earlier] = [inside(period), inside(previous)]
  const steps = [...byFlow].flatMap(([flow, own]) => {
    const labels = new Map<string, string | undefined>()
    type Held = { time: number[]; waiting: number[]; before: number[]; late: number }
    const lengths = new Map<string, Held>()
    const timed = new Set<string>()
    const latest = new Map<string, FlowStep>()
    for (const { stays, definition } of own) {
      const form = definition.steps[0]?.key
      const known = new Map(definition.steps.map((step) => [step.key, step]))
      for (const step of definition.steps) {
        labels.set(step.key, step.label)
        latest.set(step.key, step)
        const timers = [step, ...partsOf(step)]
        if (timers.some((one) => one.deadlineMinutes !== undefined)) timed.add(step.key)
      }
      for (const stay of stays) {
        // The form of a request that came back is the work of its author, not a step that people wait for.
        if (stay.step === form || stay.end === 'closed') continue
        const held = lengths.get(stay.step) ?? { time: [], waiting: [], before: [], late: 0 }
        lengths.set(stay.step, held)
        const took = stay.waitingMs + stay.workingMs
        if (earlier(stay.to)) held.before.push(took)
        if (!within(stay.to)) continue
        held.time.push(took)
        held.waiting.push(stay.waitingMs)
        if (isLate(known.get(stay.step), stay) === true) held.late += 1
      }
    }
    const open = own.map(({ row }) => row).filter((row) => matchesFilter(row, 'waiting'))
    const passed = [...lengths].flatMap(([key, held]) => (held.time.length > 0 ? [key] : []))
    const keys = new Set([...passed, ...open.map((row) => row.currentStep ?? '')])
    return [...keys]
      .filter((key) => key !== '')
      .map((step): OverviewStep => {
        const label = labels.get(step)
        const held = lengths.get(step)
        const waits = open.filter((row) => row.currentStep === step)
        const parts = partsPerformance(latest.get(step), own, waits, within)
        return {
          flow,
          step,
          ...(label === undefined ? {} : { label }),
          passes: held?.time.length ?? 0,
          time: timesOf(held?.time ?? []),
          waiting: timesOf(held?.waiting ?? []),
          before: timesOf(held?.before ?? []),
          late: held?.late ?? 0,
          timed: timed.has(step),
          ...openNow(waits),
          ...(parts.length === 0 ? {} : { parts }),
        }
      })
  })
  // A step with too few passes for a typical time cannot say that it is slow.
  return steps.sort(
    (a, b) =>
      (b.time.medianMs ?? -1) - (a.time.medianMs ?? -1) ||
      b.overdue - a.overdue ||
      b.open - a.open ||
      `${a.flow}/${a.step}`.localeCompare(`${b.flow}/${b.step}`)
  )
}

const DECISIONS: ReadonlySet<string> = new Set([STEP_COMPLETED, STEP_DECIDED, STEP_SENT_BACK])

/** What is open with each person now, and how many decisions they made. It says no speed of anybody. */
function peopleOf(submissions: readonly Reported[], period: Period): readonly OverviewPerson[] {
  const within = inside(period)
  type Count = { open: number; overdue: number; mayTake: number; decided: number }
  const people = new Map<ActorId, Count>()
  const of = (id: ActorId): Count => {
    const held = people.get(id) ?? { open: 0, overdue: 0, mayTake: 0, decided: 0 }
    people.set(id, held)
    return held
  }
  for (const { row, log } of submissions) {
    if (matchesFilter(row, 'waiting')) {
      if (row.holder === undefined) for (const id of row.assignees) of(id).mayTake += 1
      else {
        of(row.holder).open += 1
        if (row.overdue) of(row.holder).overdue += 1
      }
    }
    for (const { type, at, actor, payload } of standingEvents(log)) {
      // A group step that closed because somebody left was decided by nobody (AS-7).
      if (!DECISIONS.has(type) || actor === undefined || payload.decision === false) continue
      if (within(at)) of(actor).decided += 1
    }
  }
  return [...people].map(([id, count]) => ({ id, ...count })).sort((a, b) => (a.id < b.id ? -1 : 1))
}
