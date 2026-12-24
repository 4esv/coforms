// VT-7, VT-9, I4, I6: the stays of a submission at its steps, folded from its
// own events. A stay begins when the submission enters a step and ends when
// the step completes, sends it back, or the submission is closed. The time in
// a stay is split in two: nobody has the task, or somebody works on it. The
// board and the performance over time read the same stays, so they agree.

import { STEP_CLAIMED, STEP_COMPLETED } from './action.js'
import { STEP_DECIDED } from './decide.js'
import type { FlowDefinition } from './definition.js'
import { groupCompletionOf } from './group.js'
import type { Log } from './operation.js'
import { SEND_BACK_OUTCOME, STEP_SENT_BACK } from './sendBack.js'
import { INSTANCE_STARTED, INSTANCE_SUBMITTED } from './submission.js'
import { STEP_TAKEN_OVER } from './takeover.js'
import { standingEvents, TASK_REASSIGNED, TASK_RELEASED } from './undo.js'
import { INSTANCE_CANCELLED, INSTANCE_UNDONE, INSTANCE_WITHDRAWN } from './withdraw.js'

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
}

type OpenStay = {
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
  const enter = (step: string | undefined, at: number, held = false): void => {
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
        enter(next, at)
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
        leave(at, 'completed')
        enter(next, at)
        continue
      case STEP_SENT_BACK: {
        // The event names the outcome when it is another one that leads back (ADR 0018).
        choose(open, payload.outcome ?? SEND_BACK_OUTCOME)
        leave(at, 'sent-back')
        const to = textOf(payload.to)
        enter(to, at, to === form)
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
  const { since: _since, held: _held, ...rest } = stay
  return { ...rest, choices: [...stay.choices] }
}

function choose(stay: OpenStay | undefined, outcome: unknown): void {
  const chosen = textOf(outcome)
  if (stay !== undefined && chosen !== undefined) stay.choices.push(chosen)
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}
