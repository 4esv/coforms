// Issue #244, S14, VT-1, VT-2, VT-3, WF-1, WF-3, I4, I6, I8, A4: the per-step
// tracker of an instance.
//
// VT-2: each instance has a step tracker. Each step shows one state: not
// reached, unopened, opened, completed, skipped or sent back. S14: Sam reads
// the tracker on the instance page, so a skipped step shows the condition that
// skipped it and the open step shows who holds it.
//
// The tracker is a projection of the instance, the definition that the instance
// is pinned to (DF-2) and the log (I4). It folds the instance's own events in
// log order: the start's `skipped` payload, a `step.skipped@1`, a claim or a
// takeover, a completion, a send back, and a withdraw, a cancel or an undo.
// Events of another instance never reach the fold, so the tracker never shows
// another instance's history. The tracker never invents a state: a step with no
// event and no current step is `not-reached`. It reads no clock, no random
// source and no I/O (I6), so two reads of the same log answer the same tracker.

import { nextStep, STEP_CLAIMED, STEP_COMPLETED } from './action.js'
import { STEP_DECIDED } from './decide.js'
import type { FlowDefinition, FlowStep, JsonValue } from './definition.js'
import {
  type Decision,
  type GroupCompletion,
  type GroupRound,
  groupCompletionOf,
  pendingOf,
  requiredOf,
} from './group.js'
import type { Instance } from './instance.js'
import type { ActorId, Event, Log } from './operation.js'
import { escalationAssigneesOfEvent, MINUTE_MS, TIMER_FIRED } from './reminders.js'
import { STEP_SENT_BACK } from './sendBack.js'
import { INSTANCE_STARTED, INSTANCE_SUBMITTED } from './submission.js'
import { STEP_TAKEN_OVER } from './takeover.js'
import { standingEvents, TASK_REASSIGNED, TASK_RELEASED } from './undo.js'
import { INSTANCE_CANCELLED, INSTANCE_UNDONE, INSTANCE_WITHDRAWN } from './withdraw.js'
import { comingSkips, readSkipped, STEP_SKIPPED } from './workflow.js'

/** The state of one step of the tracker (VT-2, S14). */
export type TrackerState =
  | 'not-reached'
  | 'unopened'
  | 'opened'
  | 'completed'
  | 'skipped'
  | 'sent-back'

/**
 * One step of the tracker (VT-2, S14). It is one definition step in definition
 * order. `holder` is the holder of the current open step, `condition` is the
 * condition that skipped the step (the VT-2 reason), and `comment` is the
 * send-back comment that reopened the current step. `startAt` is when the
 * instance entered the step, `lastActivityAt` is the newest event for it, and
 * `dueAt` is its deadline counted from `startAt` (SE-4, VT-2).
 */
export type TrackerStep = {
  /** The definition key of the step (WF-1). */
  readonly key: string
  /** What a person reads for the step (ADR 0032); absent when the form gives none. */
  readonly label?: string
  /** The one state the step shows (VT-2). */
  readonly state: TrackerState
  /** The principal that holds the current open step (S09, AS-2). */
  readonly holder?: ActorId
  /** The condition that skipped the step, or that leaves a coming one out (S05, WF-1); the VT-2 reason. */
  readonly condition?: JsonValue
  /**
   * The answers of now leave this coming step out (WF-1): its state is
   * `not-reached`, and a later answer can bring it back. Present only when the
   * reader may see every answer that the condition reads (I8).
   */
  readonly notNeeded?: true
  /** The outcome that passed over the step on the way to a later one (WF-2, ADR 0018). */
  readonly outcome?: string
  /** The comment that sent the current step back (WF-3, S11). */
  readonly comment?: string
  /**
   * When the instance entered the step (VT-2, S14): the start for the first
   * active step, the completion that advanced to it, or the send back that
   * reopened it. It is absent for a step that the instance never entered.
   */
  readonly startAt?: number
  /**
   * The newest event for the step (VT-2, S14): a claim (including a takeover),
   * a completion or a send back. It is absent until the log records one, so a
   * step that waits unopened carries only its start time.
   */
  readonly lastActivityAt?: number
  /**
   * The due time of the step (VT-2, SE-4): the time the instance entered the
   * step plus the step's `deadlineMinutes`. It is absent when the step sets no
   * deadline or the instance never entered it.
   */
  readonly dueAt?: number
  /** The Unroutable queue of the current unopened step (I10, AS-5); absent when the task resolved to a person. */
  readonly queue?: string
  /**
   * When the newest reminder for the step fired (S12, SE-3, VT-2), from the
   * worker's `timer.fired@1` event; absent until one fired since the instance
   * entered the step.
   */
  readonly reminderSentAt?: number
  /** When the escalation of the step fired (S12, SE-4, VT-2); absent until it did. */
  readonly escalatedAt?: number
  /** The policy of a group step (AS-7); absent on any other step. */
  readonly completion?: GroupCompletion
  /** How many approvals the newest round of the step needs (AS-7); absent until the instance enters it. */
  readonly required?: number
  /** The outcome that counts toward `required` (AS-7). */
  readonly approves?: string
  /** The decisions of the newest round, in log order (AS-7). */
  readonly decisions?: readonly Decision[]
  /** The deciders who have not decided (AS-7); empty once the step is closed. */
  readonly pending?: readonly ActorId[]
}

/**
 * Read the per-step tracker of one instance (S14, VT-2, I4, I6). The tracker
 * holds one entry per definition step, in definition order. It follows the
 * instance's own events on the log, so a send back moves the state to the
 * target step, a completion keeps the history of an earlier step, and a done
 * instance shows every step completed or skipped. A withdrawn or cancelled
 * instance shows the history up to the close, with the step that the close
 * named as the step it was at the close and no new state. The function is pure
 * and deterministic (I6).
 *
 * `known` holds the answers that the reader may see. With them the tracker of
 * an open instance says which coming steps are not needed as it stands
 * (`comingSkips`); without them it says what the log says.
 */
export function trackerOf(
  instance: Instance,
  definition: FlowDefinition,
  log: Log,
  known?: Readonly<Record<string, JsonValue>>
): readonly TrackerStep[] {
  const folded = fold(instance, definition, log)
  const out = known === undefined ? undefined : comingSkips(definition, instance.currentStep, known)
  return definition.steps.map((step) => {
    const tracked = entry(step, folded, instance.rounds?.[step.key], instance.queue)
    const skips = out?.get(step.key)
    if (tracked.state === 'not-reached' && skips === true) {
      return { ...tracked, condition: step.skipWhen, notNeeded: true }
    }
    // A send back went before a step that was skipped, and the answers bring it in now (WF-3).
    if (tracked.state === 'skipped' && skips === false) {
      const { condition: _, outcome: __, ...rest } = tracked
      return { ...rest, state: 'not-reached' }
    }
    return tracked
  })
}

/** The steps that the instance takes, as it stands: without the skipped ones and those not needed (VT-1). */
export function pathOf(tracker: readonly TrackerStep[]): readonly TrackerStep[] {
  return tracker.filter((step) => step.state !== 'skipped' && step.notNeeded !== true)
}

/** The state of every step as the instance's own events record it. */
type Folded = {
  readonly states: ReadonlyMap<string, TrackerState>
  readonly conditions: ReadonlyMap<string, JsonValue>
  /** The outcome that passed over each step (ADR 0018). */
  readonly passed: ReadonlyMap<string, string>
  readonly comments: ReadonlyMap<string, string>
  /** When the instance entered each step (VT-2, S14). */
  readonly starts: ReadonlyMap<string, number>
  /** The newest event for each step (VT-2, S14). */
  readonly activities: ReadonlyMap<string, number>
  /** The newest reminder that fired for each step (S12, SE-3). */
  readonly reminders: ReadonlyMap<string, number>
  /** The escalation that fired for each step (S12, SE-4). */
  readonly escalations: ReadonlyMap<string, number>
  readonly currentStep?: string
  readonly holder?: ActorId
  readonly queue?: string
}

/**
 * Fold the instance's own events into its per-step state (I4). The start is the
 * first event of an instance, so later events act on the state it sets. An
 * instance without an id has no events of its own, so the fold keeps the
 * current step and holder that the instance records.
 */
function fold(instance: Instance, definition: FlowDefinition, log: Log): Folded {
  const states = new Map<string, TrackerState>()
  const conditions = new Map<string, JsonValue>()
  const passed = new Map<string, string>()
  const comments = new Map<string, string>()
  const starts = new Map<string, number>()
  const activities = new Map<string, number>()
  const reminders = new Map<string, number>()
  const escalations = new Map<string, number>()
  const skip = (event: Event): void => {
    for (const { step, condition, outcome } of readSkipped(event.payload.skipped)) {
      states.set(step, 'skipped')
      conditions.delete(step)
      passed.delete(step)
      if (condition !== undefined) conditions.set(step, condition)
      if (outcome !== undefined) passed.set(step, outcome)
    }
  }
  let currentStep = instance.currentStep
  let holder = instance.holder
  let queue = instance.queue
  for (const event of ownEvents(instance, log)) {
    if (event.type === INSTANCE_STARTED) {
      currentStep = stringField(event.payload, 'currentStep') ?? instance.currentStep
      holder = undefined
      queue = stringField(event.payload, 'queue')
      if (currentStep !== undefined) starts.set(currentStep, event.at)
      skip(event)
      continue
    }
    if (event.type === INSTANCE_SUBMITTED) {
      // The submit completes the request form, the first step, skips the
      // steps the data skips, and enters the next step (ADR 0014, WF-1, S05).
      const step = stringField(event.payload, 'step')
      if (step !== undefined) {
        states.set(step, 'completed')
        activities.set(step, event.at)
      }
      skip(event)
      holder = undefined
      currentStep = stringField(event.payload, 'currentStep')
      if (currentStep !== undefined) {
        starts.set(currentStep, event.at)
        // A resubmission enters the step again (WF-3, S11): it waits to be
        // opened, whatever its earlier round recorded (VT-2).
        states.delete(currentStep)
      }
      queue = stringField(event.payload, 'queue')
      continue
    }
    if (event.type === STEP_CLAIMED) {
      const step = stringField(event.payload, 'step')
      if (step === undefined) continue
      states.set(step, 'opened')
      activities.set(step, event.at)
      holder = stringField(event.payload, 'holder') ?? event.actor
      currentStep = step
      queue = undefined
      continue
    }
    if (event.type === STEP_TAKEN_OVER) {
      const step = stringField(event.payload, 'step')
      if (step === undefined) continue
      states.set(step, 'opened')
      activities.set(step, event.at)
      holder = stringField(event.payload, 'to') ?? event.actor
      currentStep = step
      queue = undefined
      continue
    }
    if (event.type === TASK_RELEASED) {
      // The task is back in the pool: the step waits to be opened again (AS-2).
      const step = stringField(event.payload, 'step')
      if (step === undefined) continue
      states.set(step, 'unopened')
      activities.set(step, event.at)
      holder = undefined
      currentStep = step
      continue
    }
    if (event.type === STEP_DECIDED) {
      const step = stringField(event.payload, 'step')
      if (step === undefined) continue
      states.set(step, 'opened')
      activities.set(step, event.at)
      continue
    }
    if (event.type === TASK_REASSIGNED) {
      const step = stringField(event.payload, 'step')
      if (step === undefined) continue
      if (groupCompletionOf(definition.steps.find((entry) => entry.key === step)) !== undefined) {
        // The deciders changed (AS-7): nobody opened or holds the step.
        activities.set(step, event.at)
        continue
      }
      states.set(step, 'opened')
      activities.set(step, event.at)
      holder = stringField(event.payload, 'to')
      currentStep = step
      queue = undefined
      continue
    }
    if (event.type === STEP_COMPLETED) {
      const step = stringField(event.payload, 'step')
      if (step === undefined) continue
      states.set(step, 'completed')
      comments.delete(step)
      activities.set(step, event.at)
      holder = undefined
      // The completion records the route it decided and the steps it skipped
      // (WF-1, S05, I4); an older event advances in definition order.
      skip(event)
      const recorded = 'currentStep' in event.payload || event.payload.done === true
      const next = recorded
        ? stringField(event.payload, 'currentStep')
        : nextStep(definition, step)?.key
      if (next !== undefined) {
        starts.set(next, event.at)
        // The instance enters the next step now: an earlier round of it, before
        // a send back, no longer says whether it is opened (VT-2).
        states.delete(next)
      }
      currentStep = next
      queue = stringField(event.payload, 'queue')
      continue
    }
    if (event.type === STEP_SENT_BACK) {
      const to = stringField(event.payload, 'to')
      if (to === undefined) continue
      // The step that sent it back keeps its earlier state (VT-2); the target
      // step is sent back and carries the comment that reopened it (WF-3).
      states.set(to, 'sent-back')
      const comment = stringField(event.payload, 'comment')
      if (comment === undefined) comments.delete(to)
      else comments.set(to, comment)
      // The send back is the newest event for the step it left and for the
      // step it reopens, so both carry it as their last activity (VT-2).
      const from = stringField(event.payload, 'from')
      if (from !== undefined) activities.set(from, event.at)
      starts.set(to, event.at)
      activities.set(to, event.at)
      holder = undefined
      currentStep = to
      queue = stringField(event.payload, 'queue')
      continue
    }
    if (event.type === TIMER_FIRED) {
      // The worker's record of a reminder or the escalation (S12, SE-3,
      // SE-4): the step shows when it fired, as the live view of the timers.
      const step = stringField(event.payload, 'step')
      const kind = stringField(event.payload, 'kind')
      if (step === undefined) continue
      if (kind === 'reminder') reminders.set(step, event.at)
      if (kind === 'escalation') {
        escalations.set(step, event.at)
        // Somebody whom the escalation adds takes the step off the queue (I10, AS-5).
        const added = escalationAssigneesOfEvent(event) ?? []
        if (step === currentStep && added.some((entry) => entry.members.length > 0)) {
          queue = undefined
        }
      }
      continue
    }
    if (event.type === STEP_SKIPPED) {
      const step = stringField(event.payload, 'step')
      if (step === undefined) continue
      states.set(step, 'skipped')
      if (event.payload.condition !== undefined) {
        conditions.set(step, event.payload.condition as JsonValue)
      }
      continue
    }
    if (event.type === INSTANCE_WITHDRAWN || event.type === INSTANCE_CANCELLED) {
      // The close shows the step it closed and the holder it closed with, and
      // it adds no state of its own (VT-2, S13).
      currentStep = stringField(event.payload, 'step') ?? instance.previousStep
      holder = stringField(event.payload, 'holder')
      queue = undefined
      continue
    }
    if (event.type === INSTANCE_UNDONE) {
      // The undo restores the step and the holder that the close recorded (WF-5).
      currentStep = stringField(event.payload, 'step')
      holder = stringField(event.payload, 'holder')
      queue = undefined
    }
  }
  return {
    states,
    conditions,
    passed,
    comments,
    starts,
    activities,
    reminders,
    escalations,
    currentStep,
    holder,
    queue,
  }
}

/** The events that name this instance (I4); an instance without an id owns none. */
function ownEvents(instance: Instance, log: Log): readonly Event[] {
  if (instance.instanceId === undefined) return []
  // An undone action no longer moves a step (S16, D6); the timeline keeps it.
  return standingEvents(log.filter((event) => event.payload.instanceId === instance.instanceId))
}

/**
 * One tracker entry for a definition step (VT-2). A state that the log records
 * wins. Otherwise the current step is opened when it has a holder and unopened
 * when it has none, and every other step is not reached; the tracker never
 * invents a state. The entry carries the due time when the step sets a deadline
 * and the instance has entered it (VT-2, SE-4).
 */
function entry(
  step: FlowStep,
  folded: Folded,
  round: GroupRound | undefined,
  currentQueue: string | undefined
): TrackerStep {
  const key = step.key
  // The deciders of a group step decide its queue, not the last event (AS-7).
  const queue = round === undefined ? folded.queue : currentQueue
  const recorded = folded.states.get(key)
  const state: TrackerState =
    recorded ??
    (key === folded.currentStep
      ? folded.holder === undefined
        ? 'unopened'
        : 'opened'
      : 'not-reached')
  const waits = state === 'unopened' || round !== undefined
  return {
    key,
    ...(step.label === undefined ? {} : { label: step.label }),
    state,
    ...(state === 'opened' && key === folded.currentStep && folded.holder !== undefined
      ? { holder: folded.holder }
      : {}),
    ...(state === 'skipped' && folded.conditions.has(key)
      ? { condition: folded.conditions.get(key) }
      : {}),
    ...(state === 'skipped' && folded.passed.has(key) ? { outcome: folded.passed.get(key) } : {}),
    ...(state === 'sent-back' && folded.comments.has(key)
      ? { comment: folded.comments.get(key) }
      : {}),
    ...(folded.starts.has(key) ? { startAt: folded.starts.get(key) } : {}),
    ...(folded.activities.has(key) ? { lastActivityAt: folded.activities.get(key) } : {}),
    ...(step.deadlineMinutes !== undefined && folded.starts.has(key)
      ? { dueAt: (folded.starts.get(key) ?? 0) + step.deadlineMinutes * MINUTE_MS }
      : {}),
    ...(waits && key === folded.currentStep && queue !== undefined ? { queue } : {}),
    ...firedSince(folded.reminders.get(key), folded.starts.get(key), 'reminderSentAt'),
    ...firedSince(folded.escalations.get(key), folded.starts.get(key), 'escalatedAt'),
    ...groupEntry(step, round),
  }
}

/** What the tracker adds for a group step (AS-7): its policy, and its newest round when it has one. */
function groupEntry(step: FlowStep, round: GroupRound | undefined): Partial<TrackerStep> {
  const completion = groupCompletionOf(step)
  if (completion === undefined) return {}
  if (round === undefined) return { completion }
  return {
    completion,
    required: requiredOf(round),
    approves: round.approves,
    decisions: round.decisions,
    pending: pendingOf(round),
  }
}

/**
 * One fired timer of the step as the tracker shows it (S12): only a firing
 * since the instance entered the step counts, so a step that a send back
 * reopened shows no reminder of its earlier round.
 */
function firedSince(
  firedAt: number | undefined,
  startAt: number | undefined,
  key: 'reminderSentAt' | 'escalatedAt'
): Partial<Record<'reminderSentAt' | 'escalatedAt', number>> {
  if (firedAt === undefined || startAt === undefined || firedAt < startAt) return {}
  return { [key]: firedAt }
}

/** One string field of an event payload; absent when the payload does not carry it. */
function stringField(payload: Readonly<Record<string, unknown>>, key: string): string | undefined {
  const value = payload[key]
  return typeof value === 'string' ? value : undefined
}
