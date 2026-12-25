// VT-9, VT-7, VT-4, I4, I6, I8: how one flow performs over a period, from the
// submissions that one reader may open. The caller authorizes them and passes
// the time; this module only counts.
//
// It measures the form, not the people. A step has its times; a person has
// only the number of tasks open with them now, and never a speed.

import type { BoardRow } from './board.js'
import { isReturned, matchesFilter, median } from './board.js'
import type { FlowDefinition, FlowStep } from './definition.js'
import type { ActorId } from './operation.js'
import { partsOf, partTimers } from './parts.js'
import { isLate, lateBy, type Stay } from './stays.js'

/** With fewer values than this a median says nothing, so the values themselves are the answer. */
export const FEWEST_FOR_TYPICAL = 5

const DAY_MS = 24 * 3_600_000
const WEEK_MS = 7 * DAY_MS
/** Monday 5 January 1970 in UTC, the first start of a week after the epoch. */
const FIRST_MONDAY = 4 * DAY_MS

/** One submission: where it stands, its stays, and the definition it runs on (DF-2). */
export type Performed = {
  readonly row: BoardRow
  readonly stays: readonly Stay[]
  readonly definition: FlowDefinition
}

/** A period: from `from` up to and without `to`. */
export type Period = { readonly from: number; readonly to: number }

/**
 * How long something took. From five values on it holds the median and the
 * time that the slowest tenth took at least; below five it holds the values.
 */
export type Times = {
  readonly count: number
  readonly medianMs?: number
  readonly slowestTenthMs?: number
  readonly values?: readonly number[]
}

export type PerformanceWeek = {
  /** Monday 00:00 UTC. */
  readonly from: number
  readonly started: number
  readonly finished: number
  readonly ended: number
}

export type PerformanceStep = {
  readonly key: string
  readonly index: number
  readonly form: boolean
  readonly retired: boolean
  /** The stays that finished in the period, and how many submissions made them. */
  readonly passes: number
  readonly submissions: number
  readonly time: Times
  readonly waiting: Times
  readonly working: Times
  readonly sentBack: number
  readonly takeovers: number
  /** Passes that finished after their due time. */
  readonly late: number
  readonly outcomes: readonly { readonly outcome: string; readonly count: number }[]
  /** At the step now, and past the due time now. */
  readonly open: number
  readonly overdue: number
  /** The parts of the step side by side (WF-6), so that the slowest one shows; absent without parts. */
  readonly parts?: readonly PartPerformance[]
}

/** How one part of a step performs (WF-6): from the entry of the step until the part had decided. */
export type PartPerformance = {
  readonly key: string
  readonly label?: string
  readonly passes: number
  readonly time: Times
  readonly late: number
  /** Whether the part has a deadline, so that late means something. */
  readonly timed: boolean
  readonly open: number
  readonly overdue: number
}

/**
 * The step where the time goes: the one with the longest wait or work in the
 * middle of its passes. A step with few passes can be it, and then `ms` is
 * absent: it seems so, and more passes will tell.
 */
export type PerformanceFinding = {
  readonly step: string
  readonly part: 'waiting' | 'working'
  readonly passes: number
  readonly ms?: number
  /** The typical time from sent to done, when this step is a part of it. */
  readonly ofMs?: number
}

export type FlowPerformance = Period & {
  readonly totals: {
    readonly started: number
    readonly finished: number
    readonly withdrawn: number
    readonly cancelled: number
    readonly open: number
    readonly endToEnd: Times
  }
  readonly weeks: readonly PerformanceWeek[]
  readonly steps: readonly PerformanceStep[]
  /** The tasks open with each person now, in the order of their ids. */
  readonly people: readonly {
    readonly id: ActorId
    readonly holds: number
    readonly mayTake: number
  }[]
  readonly finding?: PerformanceFinding
}

/**
 * The performance of one flow in a period (VT-9). `definition` is the newest
 * published version. A submission counts as started when it was first sent, and
 * a pass counts in the period that it finished in. A draft that nobody sent counts
 * nowhere (VT-4).
 */
export function flowPerformance(
  definition: FlowDefinition,
  submissions: readonly Performed[],
  period: Period
): FlowPerformance {
  // One that came back to its starter was sent all the same.
  const sent = submissions.filter(({ row }) => matchesFilter(row, undefined) || isReturned(row))
  const rows = sent.map(({ row }) => row)
  const within = (at: number | undefined): at is number =>
    at !== undefined && at >= period.from && at < period.to
  const ended = (state: BoardRow['state']): readonly BoardRow[] =>
    rows.filter((row) => row.state === state && within(row.doneAt))
  const done = ended('done')
  const open = rows.filter((row) => matchesFilter(row, 'waiting'))
  const steps = stepsOf(definition, sent, open, within)
  const totals = {
    started: rows.filter((row) => within(row.submittedAt)).length,
    finished: done.length,
    withdrawn: ended('withdrawn').length,
    cancelled: ended('cancelled').length,
    open: open.length,
    endToEnd: timesOf(
      done.flatMap((row) =>
        row.doneAt === undefined || row.submittedAt === undefined
          ? []
          : [row.doneAt - row.submittedAt]
      )
    ),
  }
  const finding = findingOf(steps, totals)
  return {
    ...period,
    totals,
    weeks: weeksOf(rows, period, within),
    steps,
    people: peopleOf(open),
    ...(finding === undefined ? {} : { finding }),
  }
}

/** The summary of some lengths of time; honest about a small number of them. */
export function timesOf(values: readonly number[]): Times {
  const count = values.length
  if (count === 0) return { count }
  const sorted = [...values].sort((a, b) => a - b)
  if (count < FEWEST_FOR_TYPICAL) return { count, values: sorted }
  return {
    count,
    medianMs: median(sorted),
    // The nearest rank: a time that one submission really took.
    slowestTenthMs: sorted[Math.ceil(count * 0.9) - 1],
  }
}

/** The Monday, 00:00 UTC, of the week that holds a time. */
export function weekOf(at: number): number {
  return FIRST_MONDAY + Math.floor((at - FIRST_MONDAY) / WEEK_MS) * WEEK_MS
}

function stepsOf(
  definition: FlowDefinition,
  submissions: readonly Performed[],
  open: readonly BoardRow[],
  within: (at: number | undefined) => at is number
): readonly PerformanceStep[] {
  type Pass = { readonly id: string; readonly stay: Stay; readonly late: boolean }
  const passes = new Map<string, Pass[]>()
  const takeovers = new Map<string, number>()
  for (const { row, stays, definition: pinned } of submissions) {
    for (const stay of stays) {
      // A stay that is open or was cut off has no length to learn from.
      if (stay.to === undefined || stay.end === 'closed' || !within(stay.to)) continue
      const step = pinned.steps.find((one) => one.key === stay.step)
      const late = isLate(step, stay) === true
      const held = passes.get(stay.step) ?? []
      held.push({ id: row.id, stay, late })
      passes.set(stay.step, held)
      takeovers.set(stay.step, (takeovers.get(stay.step) ?? 0) + stay.takeovers)
    }
  }
  const keys = definition.steps.map((step) => step.key)
  const seen = [...passes.keys(), ...open.map((row) => row.currentStep ?? '')]
  const retired = [...new Set(seen)].filter((key) => key !== '' && !keys.includes(key)).sort()
  return [...keys, ...retired].map((key, position) => {
    const here = passes.get(key) ?? []
    const waits = open.filter((row) => row.currentStep === key)
    const parts = partsPerformance(definition.steps[position], submissions, waits, within)
    return {
      key,
      index: position + 1,
      form: position === 0,
      retired: position >= keys.length,
      passes: here.length,
      submissions: new Set(here.map((pass) => pass.id)).size,
      time: timesOf(here.map(({ stay }) => stay.waitingMs + stay.workingMs)),
      waiting: timesOf(here.map(({ stay }) => stay.waitingMs)),
      working: timesOf(here.map(({ stay }) => stay.workingMs)),
      sentBack: here.filter(({ stay }) => stay.end === 'sent-back').length,
      takeovers: takeovers.get(key) ?? 0,
      late: here.filter((pass) => pass.late).length,
      outcomes: tally(here.flatMap(({ stay }) => stay.choices)),
      open: waits.length,
      overdue: waits.filter((row) => row.overdue).length,
      ...(parts.length === 0 ? {} : { parts }),
    }
  })
}

/**
 * The parts of one step in a period (WF-6, VT-9), in its order. A part that had
 * not decided when another one closed the step has no pass, because nobody
 * knows how long it would have taken. `waits` are the rows at the step now.
 */
export function partsPerformance(
  step: FlowStep | undefined,
  submissions: readonly Performed[],
  waits: readonly BoardRow[],
  within: (at: number | undefined) => at is number
): readonly PartPerformance[] {
  return partsOf(step).map(({ key, label }) => {
    const times: number[] = []
    let late = 0
    let timed = false
    for (const { stays, definition } of submissions) {
      const pinned = definition.steps.find((one) => one.key === step?.key)
      const part = partsOf(pinned).find((one) => one.key === key)
      if (pinned === undefined || part === undefined) continue
      const { deadlineMinutes } = partTimers(pinned, part)
      timed ||= deadlineMinutes !== undefined
      for (const stay of stays) {
        if (stay.step !== step?.key || stay.end === 'closed') continue
        const to = stay.parts?.find((one) => one.part === key)?.to
        if (!within(to)) continue
        times.push(to - stay.from)
        if (lateBy(deadlineMinutes, stay.from, to) === true) late += 1
      }
    }
    const open = waits.flatMap(
      (row) => row.parts?.filter((one) => one.key === key && one.state === 'waiting') ?? []
    )
    return {
      key,
      ...(label === undefined ? {} : { label }),
      passes: times.length,
      time: timesOf(times),
      late,
      timed,
      open: open.length,
      overdue: open.filter((part) => part.overdue).length,
    }
  })
}

/** How often each outcome was chosen, the most frequent first. */
function tally(
  choices: readonly string[]
): readonly { readonly outcome: string; readonly count: number }[] {
  const counts = new Map<string, number>()
  for (const choice of choices) counts.set(choice, (counts.get(choice) ?? 0) + 1)
  return [...counts]
    .map(([outcome, count]) => ({ outcome, count }))
    .sort((a, b) => b.count - a.count || (a.outcome < b.outcome ? -1 : 1))
}

function weeksOf(
  rows: readonly BoardRow[],
  period: Period,
  within: (at: number | undefined) => at is number
): readonly PerformanceWeek[] {
  const count = (times: readonly (number | undefined)[]): ReadonlyMap<number, number> => {
    const weeks = new Map<number, number>()
    for (const at of times) {
      if (within(at)) weeks.set(weekOf(at), (weeks.get(weekOf(at)) ?? 0) + 1)
    }
    return weeks
  }
  const started = count(rows.map((row) => row.submittedAt))
  const finished = count(rows.map((row) => (row.state === 'done' ? row.doneAt : undefined)))
  const ended = count(rows.map((row) => (row.state === 'done' ? undefined : row.doneAt)))
  const weeks: PerformanceWeek[] = []
  for (let from = weekOf(period.from); from < period.to; from += WEEK_MS) {
    weeks.push({
      from,
      started: started.get(from) ?? 0,
      finished: finished.get(from) ?? 0,
      ended: ended.get(from) ?? 0,
    })
  }
  return weeks
}

function peopleOf(open: readonly BoardRow[]): FlowPerformance['people'] {
  const people = new Map<ActorId, { holds: number; mayTake: number }>()
  const of = (id: ActorId) => {
    const held = people.get(id) ?? { holds: 0, mayTake: 0 }
    people.set(id, held)
    return held
  }
  for (const row of open) {
    if (row.holder !== undefined) of(row.holder).holds += 1
    else for (const id of row.assignees) of(id).mayTake += 1
  }
  return [...people].map(([id, tasks]) => ({ id, ...tasks })).sort((a, b) => (a.id < b.id ? -1 : 1))
}

function findingOf(
  steps: readonly PerformanceStep[],
  totals: FlowPerformance['totals']
): PerformanceFinding | undefined {
  // Until one step has a typical time there is nothing to compare with.
  if (steps.every((step) => step.form || step.time.medianMs === undefined)) return undefined
  let longest: { step: PerformanceStep; part: 'waiting' | 'working'; ms: number } | undefined
  for (const step of steps) {
    if (step.form) continue
    for (const part of ['waiting', 'working'] as const) {
      const ms = step[part].medianMs ?? median(step[part].values ?? []) ?? 0
      if (ms > (longest?.ms ?? 0)) longest = { step, part, ms }
    }
  }
  if (longest === undefined) return undefined
  const { step, part, ms } = longest
  const finding = { step: step.key, part, passes: step.passes }
  if (step.passes < FEWEST_FOR_TYPICAL) return finding
  // A step that most submissions skip is no part of the typical whole.
  const whole = totals.endToEnd.medianMs
  const typical = step.submissions * 2 >= totals.finished
  return {
    ...finding,
    ms,
    ...(whole !== undefined && typical && ms <= whole ? { ofMs: whole } : {}),
  }
}
