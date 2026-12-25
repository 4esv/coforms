// Issue #51, S14, VT-1, VT-2, VT-3, VT-4, AC-1, AC-4, AC-5, WF-1, WF-3, S05,
// S11, I4, I6, I8, I14: the status of a submission, and the notes and the
// fields that one actor may read.
// Issue #192, S05, I4: the skipped steps are the instance's own.
//
// S14: Sam reads where his request is. The status is a projection of the
// instance and the log (I4): the position and the total of the steps, the
// current step, its holder and its state in plain language (VT-1, VT-2). The
// state tells "waiting to be opened" from "opened, in progress" (S14), and a
// skipped step carries the condition that skipped it, read from the `skipped`
// arrays of the instance's own events (S05, WF-1, #192), so another
// instance's skip and a draft run's `step.skipped@1` are absent. Every read is
// authorized (I8): a starter always reads their own instance (AC-5), and the
// notes and the guarded values that an actor may not see are absent from the
// view (VT-3, VT-4). The functions are pure and deterministic (I6): they read
// no clock, no random source and no I/O.

import { authorize, type Grant } from './authorize.js'
import type { FlowDefinition, JsonValue } from './definition.js'
import { currentRound } from './group.js'
import type { Instance } from './instance.js'
import type { ActorId, Event, Log } from './operation.js'
import { STEP_SENT_BACK } from './sendBack.js'
import { hasStoodIn, standingOf } from './standing.js'
import { pathOf, type TrackerStep, trackerOf } from './tracker.js'
import { standingEvents } from './undo.js'
import { readSkipped, type SkippedStep } from './workflow.js'

/** The plain-language state of an instance (VT-2, S14). */
export type StatusState = 'draft' | 'waiting' | 'in-progress' | 'done' | 'withdrawn' | 'cancelled'

/** The status line of an instance (VT-1, VT-2, S14). */
export type Status = {
  /** The 1-based position of the active step among the steps that the instance takes (VT-1). */
  readonly step: number
  /**
   * How many steps the instance takes, as it stands (VT-1, WF-1): the steps of
   * the definition without the skipped ones and the coming ones that are not needed.
   */
  readonly totalSteps: number
  /**
   * The key of the active step (WF-1). It is absent when the instance is done
   * or closed, because no step is open then.
   */
  readonly currentStep?: string
  /** The principal that holds the active step (S09, AS-2); absent when nobody claimed it. */
  readonly holder?: ActorId
  /** The state in plain language (VT-2, S14). */
  readonly state: StatusState
  /** The result of the outcome that ended the instance (ADR 0018); absent when it did not, or gave none. */
  readonly result?: string
  /** The Unroutable queue of the open task (I10, AS-5); absent when the task resolved to a person. */
  readonly queue?: string
  /** The steps that a condition skipped, with the condition that skipped them (S05, #192). */
  readonly skipped: readonly SkippedStep[]
}

/**
 * One note on the timeline (VT-3): the comment that an attributed event
 * records on a step. A send back records one to the step that it addresses
 * (WF-3, S11), and the people who act on that step read it.
 */
export type Note = {
  /** The step that the note sits on (WF-3). */
  readonly step: string
  /** The step whose decision the note belongs to, when that is another one: a send back (WF-3). */
  readonly from?: string
  /** Who recorded the note (I14). */
  readonly actor: ActorId
  /** The comment itself (WF-3). */
  readonly comment: string
}

/**
 * One value that a scope guards (VT-4, FM-3, I8). Form fields arrive with
 * FM-1; until they do, a guarded value is the unit of a restricted read: the
 * `authorize` check on its scope and resource decides whether the actor sees
 * it.
 */
export type GuardedValue = {
  /** The key of the value, for example a form field key. */
  readonly key: string
  readonly value: JsonValue
  /** The scope that reads it, for example `instance.timeline`. */
  readonly scope: string
  /** What the scope applies to: `org`, `flow:<slug>` or `flow:<slug>/step:<key>`. */
  readonly resource: string
}

/** The status that one actor reads, with the notes and the values it may see (VT-3, VT-4, I8). */
export type StatusView = {
  /** Whether the actor may read the instance at all (I8, AC-5). */
  readonly readable: boolean
  /** The status line; absent when the actor may not read the instance (I8). */
  readonly status?: Status
  /** The notes that the actor may read (VT-3, I8). */
  readonly notes: readonly Note[]
  /** The guarded values that the actor may read (VT-4, I8). */
  readonly values: readonly GuardedValue[]
}

/**
 * The context that a status read needs (S14): the flow slug, the definition
 * that the instance runs on, the log (the single source of truth, I4) and the
 * scopes that apply to the acting principal (AC-1, I8). It mirrors
 * `CompletionContext` (action.ts) and `SendBackContext` (sendBack.ts).
 */
export type StatusContext = {
  readonly flow: string
  readonly definition: FlowDefinition
  readonly log: Log
  readonly grants: readonly Grant[]
}

/**
 * The status of an instance (VT-1, VT-2, S14). It is a pure function of the
 * instance, the definition and the log (I6): the position and the total come
 * from the tracker, the state from the instance's markers, and the skipped
 * steps from the instance's own events, so no other instance's skip appears
 * (S05, #192). It reads no clock, no random source and no I/O.
 */
export function status(
  instance: Instance,
  definition: FlowDefinition,
  log: Log,
  tracker: readonly TrackerStep[] = trackerOf(instance, definition, log)
): Status {
  const path = pathOf(tracker)
  const totalSteps = path.length
  return {
    step: activePosition(instance, path, log) ?? totalSteps,
    totalSteps,
    currentStep: instance.currentStep,
    holder: instance.holder,
    state: statusState(instance),
    ...(instance.result === undefined ? {} : { result: instance.result }),
    ...(instance.queue === undefined ? {} : { queue: instance.queue }),
    skipped: skippedSteps(instance, log),
  }
}

/**
 * The notes that the log records, in log order (I4, VT-3). A note is the
 * comment that an attributed event records on a step: a send back records one
 * to the step that it addresses (WF-3, S11), and a completion that carries a
 * comment sits on the step that it completed. An event without a comment
 * records no note.
 */
export function notesOf(log: Log): readonly Note[] {
  const notes: Note[] = []
  for (const event of log) {
    const note = readNote(event)
    if (note !== undefined) notes.push(note)
  }
  return notes
}

/**
 * The notes that one actor may read (VT-3, I8, ADR 0021), of an instance that
 * they may read. The comment of a decision is part of the decision: "approved
 * with conditions" says nothing without the conditions, so every reader of the
 * instance reads it.
 *
 * A step with `commentReaders: "deciders"` keeps the comments of its decisions.
 * Then an actor reads a note when it wrote the note, or when it holds one of
 * the outcome scopes of the note's step (AC-4). The starter reads a note on the
 * request form, the first step (ADR 0014, S11): a send back to the form
 * addresses the starter, who holds no outcome scope on it.
 */
export function visibleNotes(
  actor: ActorId,
  notes: readonly Note[],
  context: StatusContext,
  starter?: ActorId,
  /** The open step that the actor has in the place of somebody who may decide on it (AS-8). */
  standsOn?: string
): readonly Note[] {
  const requestForm = context.definition.steps[0]?.key
  const kept = keepsComments(context.definition)
  return notes.filter(
    (note) =>
      !kept.has(note.from ?? note.step) ||
      note.actor === actor ||
      (standsOn !== undefined && note.step === standsOn) ||
      holdsOutcomeScope(context, note.step) ||
      (starter !== undefined && actor === starter && note.step === requestForm)
  )
}

/** The steps that keep the comments of their decisions with the people who decide (VT-3, ADR 0021). */
export function keepsComments(definition: FlowDefinition): ReadonlySet<string> {
  return new Set(
    definition.steps.filter((step) => step.commentReaders === 'deciders').map((step) => step.key)
  )
}

/**
 * Whether an actor may read the comment that an event carries (VT-3, I8), so
 * that the log and the timeline agree with the notes of the read. The comment
 * of the decision that ended the instance says why it ended, so everyone who
 * reads the instance reads it, as the ending of the read shows it (ADR 0018).
 */
export function readsNoteOf(
  actor: ActorId,
  event: Event,
  context: StatusContext,
  starter?: ActorId,
  standsOn?: string
): boolean {
  if (event.payload.result !== undefined) return true
  const note = readNote(event)
  return note !== undefined && visibleNotes(actor, [note], context, starter, standsOn).length > 0
}

/**
 * The guarded values that one actor may read (VT-4, I8). Each value names the
 * scope and the resource that read it, and the engine authorizes the read
 * exactly as it authorizes a write (AC-1): a value whose scope the actor does
 * not hold is absent from the result.
 */
export function visibleValues(
  values: readonly GuardedValue[],
  grants: readonly Grant[]
): readonly GuardedValue[] {
  return values.filter((value) => authorize(grants, value.scope, value.resource))
}

/**
 * The view of an instance that one actor reads (VT-3, VT-4, AC-5, I8). The
 * starter always reads the status of their own instance (AC-5), an assignee
 * reads the instance that carries its task (AS-2), and so does a principal
 * that holds `instance.read` on the flow. The view then holds the status, the
 * notes that the actor may read (VT-3) and the guarded values that the actor
 * may read (VT-4). An actor that may not read the instance reads no status, no
 * note and no value. The function is pure and deterministic (I6).
 */
export function visibleTo(
  actor: ActorId,
  instance: Instance,
  context: StatusContext,
  values: readonly GuardedValue[] = []
): StatusView {
  if (!mayRead(actor, instance, context)) {
    return { readable: false, notes: [], values: [] }
  }
  return {
    readable: true,
    status: status(instance, context.definition, context.log),
    notes: visibleNotes(actor, notesOf(context.log), context, instance.starter),
    values: visibleValues(values, context.grants),
  }
}

/**
 * Whether an actor may read an instance (AC-5, AS-2, I8): its starter, its
 * assignee, a principal that holds `instance.read` on the flow, or a person who
 * stands in on its open task or decided on it for somebody (AS-8). The
 * step-scoped read (instances.ts, #76) reuses this exact rule, so a read and a
 * write authorize the same way (AC-1).
 */
export function mayRead(actor: ActorId, instance: Instance, context: StatusContext): boolean {
  if (actor === instance.starter) return true
  // A draft is private until its submission (ADR 0014, D1, VT-4): nobody but
  // the starter reads its contents, whatever scope they hold.
  if (instance.submitted === false) return false
  if (instance.assignees.some((assignee) => assignee.members.includes(actor))) return true
  if (standingOf(instance, actor) !== undefined || hasStoodIn(instance, actor)) return true
  return authorize(context.grants, 'instance.read', `flow:${context.flow}`)
}

/** The state of an instance in plain language (VT-2, S14). */
function statusState(instance: Instance): StatusState {
  if (instance.withdrawal === 'withdrawn') return 'withdrawn'
  if (instance.withdrawal === 'cancelled') return 'cancelled'
  if (instance.done === true) return 'done'
  if (instance.submitted === false) return 'draft'
  if (instance.holder !== undefined) return 'in-progress'
  // Nobody holds a group step; the first decision starts it (AS-7).
  if ((currentRound(instance)?.decisions.length ?? 0) > 0) return 'in-progress'
  if (instance.openParts?.some((part) => part.approvals > 0)) return 'in-progress'
  return 'waiting'
}

/**
 * The 1-based position of the active step on the path (VT-1). The active
 * step is the current step, or the step that a withdraw or a cancel closed
 * (WF-5), or the step whose outcome ended the instance (ADR 0018). A done
 * instance has no other active step, so the caller uses the last position.
 */
function activePosition(
  instance: Instance,
  path: readonly TrackerStep[],
  log: Log
): number | undefined {
  const key = instance.currentStep ?? instance.previousStep ?? endedAt(instance, log)
  if (key === undefined) return undefined
  const index = path.findIndex((step) => step.key === key)
  return index === -1 ? undefined : index + 1
}

/** The step whose outcome gave the instance its result (ADR 0018). */
function endedAt(instance: Instance, log: Log): string | undefined {
  if (instance.result === undefined || instance.instanceId === undefined) return undefined
  const own = log.filter((event) => event.payload.instanceId === instance.instanceId)
  const step = standingEvents(own).findLast((event) => event.payload.result !== undefined)?.payload
    .step
  return typeof step === 'string' ? step : undefined
}

/**
 * The skipped steps that the instance's own events record, in log order (S05,
 * WF-1, #192). An event belongs to the instance when its payload names the
 * same instance id, so another instance's skip and a draft run's
 * `step.skipped@1` event, which carries no instance id, are absent (I4). An
 * instance without an id has no events of its own and reports no skip.
 */
function skippedSteps(instance: Instance, log: Log): readonly SkippedStep[] {
  if (instance.instanceId === undefined) return []
  const skipped: SkippedStep[] = []
  for (const event of standingEvents(log)) {
    if (event.payload.instanceId !== instance.instanceId) continue
    skipped.push(...readSkipped(event.payload.skipped))
  }
  return skipped
}

/** The event of a prepared decision, as a literal: prepare.ts imports the modules that import this one. */
const PREPARED = 'task.prepared@1'

/** Read the note that one event records (VT-3, WF-3); absent when the event records none. */
function readNote(event: Event): Note | undefined {
  // The words that an agent proposes are nobody's note (AG-4).
  if (event.actor === undefined || event.type === PREPARED) return undefined
  const comment = event.payload.comment
  if (typeof comment !== 'string') return undefined
  const back = event.type === STEP_SENT_BACK
  const step = back ? event.payload.to : event.payload.step
  if (typeof step !== 'string') return undefined
  const from = back ? event.payload.from : undefined
  return { step, ...(typeof from === 'string' ? { from } : {}), actor: event.actor, comment }
}

/** Whether an actor holds one of the outcome scopes of a step (AC-4, I8). */
function holdsOutcomeScope(context: StatusContext, step: string): boolean {
  const definitionStep = context.definition.steps.find((candidate) => candidate.key === step)
  if (definitionStep === undefined) return false
  const resource = `flow:${context.flow}/step:${step}`
  return (definitionStep.outcomes ?? []).some((outcome) =>
    authorize(context.grants, `step.outcome:${outcome}`, resource)
  )
}
