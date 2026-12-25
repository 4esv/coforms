// VT-7, VT-9, I4, I6: the stays of a submission at its steps, folded from its
// own events. A stay begins when the submission enters a step and ends when
// the step completes, sends it back, or the submission is closed. The time in
// a stay is split in two: nobody has the task, or somebody works on it. The
// board and the performance over time read the same stays, so they agree.

import { STEP_CLAIMED, STEP_COMPLETED } from './action.js'
import { DECIDER_REMOVED, STEP_DECIDED } from './decide.js'
import type { FlowDefinition, FlowStep } from './definition.js'
import { groupCompletionOf } from './group.js'
import type { Log } from './operation.js'
import { partsOf, partTimers } from './parts.js'
import { MINUTE_MS } from './reminders.js'
import { SEND_BACK_OUTCOME, STEP_SENT_BACK } from './sendBack.js'
import { INSTANCE_STARTED, INSTANCE_SUBMITTED } from './submission.js'
import { STEP_TAKEN_OVER } from './takeover.js'
import { standingEvents, TASK_REASSIGNED, TASK_RELEASED } from './undo.js'
import { INSTANCE_CANCELLED, INSTANCE_UNDONE, INSTANCE_WITHDRAWN } from './withdraw.js'
import { readSkippedParts } from './workflow.js'

/** One stay of a submission at one step. */
export type Stay = {
  readonly step: string
  readonly from: number
  /** Absent while the submission is at the step. */
  readonly to?: number
  /** `closed` is a withdrawal or a cancellation: the step itself did not finish. */
  readonly end?: 'completed' | 'sent-back' | 'closed'
  /** The time nobody had the task; for a step that several people decide, until the first decision. */
  readonly waitingMs: number
  readonly workingMs: number
  /** The outcomes people chose, in order: several for a group step, `send_back` for a send back. */
  readonly choices: readonly string[]
  readonly takeovers: number
  /** The parts of the step that applied, in its order (WF-6); absent on a step without parts. */
  readonly parts?: readonly PartStay[]
}

/** One part of a stay (WF-6). It begins with the stay, because the parts run side by side. */
export type PartStay = {
  readonly part: string
  /** When the part had approved, or chose the outcome that closed the step; absent when it did neither. */
  readonly to?: number
}

type OpenStay = {
  parts: { part: string; to?: number }[]
  step: string
  from: number
  waitingMs: number
  workingMs: number
  choices: string[]
  takeovers: number
  /** When the task last went to somebody, or back to nobody. */
  since: number
  held: boolean
}

/**
 * The stays of one submission, oldest first (I4). `log` holds its own events.
 * The first time in the request form is a private draft, so it is no stay
 * (VT-4). A form that a step sent back is one, all of it worked on: both of
 * its ends are on the timeline.
 */
export function staysOf(definition: FlowDefinition, log: Log): readonly Stay[] {
  const form = definition.steps[0]?.key
  const groups = new Set(
    definition.steps.filter((step) => groupCompletionOf(step) !== undefined).map((step) => step.key)
  )
  const stays: Stay[] = []
  let open: OpenStay | undefined
  let closed: OpenStay | undefined

  const count = (stay: OpenStay, at: number): void => {
    const spent = Math.max(0, at - stay.since)
    if (stay.held) stay.workingMs += spent
    else stay.waitingMs += spent
    stay.since = at
  }
  const hold = (at: number, held: boolean): void => {
    if (open === undefined) return
    count(open, at)
    open.held = held
  }
  const leave = (at: number, end: NonNullable<Stay['end']>): void => {
    if (open === undefined) return
    count(open, at)
    stays.push({ ...finished(open), to: at, end })
    open = undefined
  }
  /** The parts that an event completed, as the engine recorded them (`approvedParts`). */
  const approve = (parts: unknown, at: number): void => {
    for (const one of open?.parts ?? []) {
      if (Array.isArray(parts) && parts.includes(one.part)) one.to = at
    }
  }
  const enter = (step: string | undefined, at: number, held = false, skipped?: unknown): void => {
    const out = new Set(readSkippedParts(skipped).map(({ part }) => part))
    const entered = definition.steps.find(({ key }) => key === step)
    open =
      step === undefined
        ? undefined
        : {
            step,
            from: at,
            waitingMs: 0,
            workingMs: 0,
            choices: [],
            takeovers: 0,
            since: at,
            held,
            parts: partsOf(entered).flatMap(({ key }) => (out.has(key) ? [] : [{ part: key }])),
          }
  }

  for (const event of standingEvents(log)) {
    const { type, at, payload } = event
    const next = textOf(payload.currentStep)
    switch (type) {
      case INSTANCE_STARTED:
        continue
      case INSTANCE_SUBMITTED:
        leave(at, 'completed')
        enter(next, at, false, payload.skippedParts)
        continue
      case STEP_CLAIMED:
        hold(at, true)
        continue
      case STEP_TAKEN_OVER:
        hold(at, true)
        if (open !== undefined) open.takeovers += 1
        continue
      case TASK_REASSIGNED:
        // On a group step the deciders changed, and nobody holds it (AS-7).
        if (open !== undefined && !groups.has(open.step)) hold(at, true)
        continue
      case TASK_RELEASED:
        hold(at, false)
        continue
      case STEP_DECIDED:
        hold(at, true)
        choose(open, payload.outcome)
        approve(payload.approvedParts, at)
        continue
      case DECIDER_REMOVED:
        approve(payload.approvedParts, at)
        continue
      case STEP_COMPLETED:
        // The engine closes a group step with `decision: false` when a decider
        // leaves; nobody chose that outcome.
        if (payload.decision !== false) choose(open, payload.outcome)
        // One decision of several leaves the submission where it is.
        if (next !== undefined && next === open?.step) {
          hold(at, true)
          continue
        }
        approve([payload.part], at)
        leave(at, 'completed')
        enter(next, at, false, payload.skippedParts)
        continue
      case STEP_SENT_BACK: {
        // The event names the outcome when it is another one that leads back (ADR 0018).
        choose(open, payload.outcome ?? SEND_BACK_OUTCOME)
        approve([payload.part], at)
        leave(at, 'sent-back')
        const to = textOf(payload.to)
        enter(to, at, to === form, payload.skippedParts)
        continue
      }
      case INSTANCE_WITHDRAWN:
      case INSTANCE_CANCELLED:
        closed = open
        leave(at, 'closed')
        continue
      case INSTANCE_UNDONE:
        // The stay goes on as if nobody had closed it.
        if (closed === undefined) continue
        stays.pop()
        open = closed
        closed = undefined
        continue
    }
  }
  if (open !== undefined) stays.push(finished(open))
  return stays
}

function finished(stay: OpenStay): Stay {
  const { since: _since, held: _held, parts, ...rest } = stay
  return {
    ...rest,
    choices: [...stay.choices],
    ...(parts.length === 0 ? {} : { parts: parts.map((part) => ({ ...part })) }),
  }
}

/**
 * Whether a stay ended after its due time (SE-4), or undefined when it had
 * none. A step with parts is late when one of its parts is (WF-6).
 */
export function isLate(step: FlowStep | undefined, stay: Stay): boolean | undefined {
  if (step === undefined || stay.to === undefined) return undefined
  const ends = stay.to
  if (stay.parts === undefined) return lateBy(step.deadlineMinutes, stay.from, ends)
  const verdicts = stay.parts.map(({ part, to }) => {
    const found = partsOf(step).find(({ key }) => key === part)
    const minutes = found === undefined ? undefined : partTimers(step, found).deadlineMinutes
    return lateBy(minutes, stay.from, to ?? ends)
  })
  if (verdicts.includes(true)) return true
  return verdicts.includes(false) ? false : undefined
}

/** Whether a task that began at `from` ended after its deadline; undefined when it had none. */
export function lateBy(minutes: number | undefined, from: number, to: number): boolean | undefined {
  return minutes === undefined ? undefined : to - from > minutes * MINUTE_MS
}

function choose(stay: OpenStay | undefined, outcome: unknown): void {
  const chosen = textOf(outcome)
  if (stay !== undefined && chosen !== undefined) stay.choices.push(chosen)
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}
