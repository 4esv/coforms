// Issue #76, FM-3, FM-7, VT-4, S14, DF-2, DX-1, I4, I6, I8, A9: the read half
// of FM-3, the instance as a step sees it, through the public API. #187 put an
// instance id on the log; these functions read it back. #177 wrote the values
// that a form holds; this closes FM-7's "the values are read back through the
// public API only".
//
// The projection folds the events whose payload names one instance, in log
// order, into that instance (I4). Events of another instance never affect the
// result: the fold filters by the instance id before it reads anything else.
// The fold also carries the version counter that the write path keeps (I5,
// #191): the start is version 0, each accepted action advances the counter by
// one, and a submit keeps it, so a completion intent that resolves through the
// projection passes the version that `complete()` expects rather than an
// accidental 0.
// The step-scoped read then narrows the instance to the actor and to the
// current step: the rules of the step (FM-2) decide what it shows, requires
// and collapses, the fields it does not make visible are absent (FM-3),
// the fields it makes editable are editable only for an assignee, and the
// actor must be allowed to read the instance at all (I8). Every function is
// pure and deterministic (I6): it reads no clock, no random source and no I/O.

import { nextStep, STEP_CLAIMED, STEP_COMPLETED, withCaptured } from './action.js'
import { authorize } from './authorize.js'
import { DECIDER_REMOVED, STEP_DECIDED } from './decide.js'
import {
  type CommentReaders,
  type ControlType,
  type FlowDefinition,
  type FlowStep,
  fieldsOf,
  type JsonValue,
  takeoverIdleMs,
} from './definition.js'
import { editableKeys } from './editable.js'
import { publishedByHash } from './flow.js'
import {
  closeRound,
  currentRound,
  type Decision,
  enterRound,
  groupCompletionOf,
  isShort,
  pendingOf,
  withDeciders,
  withDecision,
  withRound,
} from './group.js'
import { type Assignee, type Instance, mergeAssignees, recordAssignees } from './instance.js'
import { type ActorId, type Event, eventsOfInstance, type Log } from './operation.js'
import { type PreparedDecision, preparedFor } from './prepare.js'
import { reassigned } from './reassign.js'
import {
  assigneesAddedBy,
  escalationAddsOfEvent,
  escalationAssigneesOfEvent,
  TIMER_FIRED,
} from './reminders.js'
import { isLiveTarget } from './resolve.js'
import { queueOf, type TargetResolver, UNROUTABLE_QUEUE } from './routing.js'
import { evaluateRules } from './rules.js'
import { outcomesOf } from './seat.js'
import { SEND_BACK_OUTCOME, STEP_SENT_BACK } from './sendBack.js'
import { type SignatureView, signatureKeys, signatureViews, withSignatures } from './signature.js'
import {
  actsFor,
  seatsWaiting,
  standingOf,
  standingsOf,
  standsForOf,
  withStoodIn,
} from './standing.js'
import {
  mayRead,
  type Note,
  notesOf,
  type Status,
  type StatusContext,
  status,
  visibleNotes,
} from './status.js'
import { DRAFT_EDITED, INSTANCE_STARTED, INSTANCE_SUBMITTED } from './submission.js'
import { claimTimeOf, STEP_TAKEN_OVER } from './takeover.js'
import { teamMembership } from './teams.js'
import { type TrackerStep, trackerOf } from './tracker.js'
import type { Transitions } from './transitions.js'
import {
  DEFAULT_UNDO_HOURS,
  EVENT_UNDONE,
  standingEvents,
  TASK_REASSIGNED,
  TASK_RELEASED,
  type UndoableAction,
  undoableAction,
  undoneSeqs,
} from './undo.js'
import { DRAFT_REBOUND, type Misfit } from './version.js'
import { fieldReader, visibleSteps } from './visibility.js'
import { INSTANCE_CANCELLED, INSTANCE_UNDONE, INSTANCE_WITHDRAWN } from './withdraw.js'
import { readSkippedParts } from './workflow.js'

/**
 * An instance that the projection found on the log (#76, FM-3, DX-1). It always
 * names the instance id, because `instanceOf` finds the start event by that id,
 * so a view that the read returns carries a defined id.
 */
export type ProjectedInstance = Instance & {
  readonly instanceId: string
  /** The flow that the start recorded (#222, I4); it names the flow a read authorizes on. */
  readonly flow: string
}

/**
 * One field of the current step as the read returns it (#228, #230, FM-1, FM-3).
 * It is the part of the definition that the form needs beside the values: the
 * key, the human label when it has one, the control, and the options of a
 * choice control. A field the step does not make visible is absent, exactly as
 * its value is (FM-3 criterion 1).
 */
type InstanceViewField = {
  readonly key: string
  readonly control: ControlType
  readonly label?: string
  readonly help?: string
  readonly currency?: string
  readonly statement?: string
  readonly options?: readonly string[]
}

/** One part that waits for a decision of the reader, and what they may choose there (WF-6, AC-4). */
export type OwnPart = {
  readonly key: string
  readonly allowedOutcomes: readonly string[]
  /** Whose decision it is, when the reader stands in for somebody (AS-8). */
  readonly standsFor?: ActorId
}

/**
 * The instance as one actor and one step see it (#76, FM-3, FM-7, VT-4, I8).
 * `visible` is the field keys the current step shows, in definition order,
 * `editable` is the field keys the actor may change (empty for one that may
 * read but is not an assignee of the step), and `values` holds only the field
 * keys the step makes visible, so a field the step hides is absent from the
 * response (FM-3 criterion 1). The rules of the step (FM-2) decide all of it,
 * and the view carries the two states it did not before: `required` and
 * `collapsed`. `fields` and `outcomes` carry the visible field definitions and
 * the outcomes of the current step, so a step assignee renders and completes
 * the task without reading the whole published definition (#228, AC-4).
 */
export type InstanceView = {
  /** The id of the instance the view describes (DX-1, #187). */
  readonly instanceId: string
  /** The status line of the instance (VT-1, VT-2, S14), reused from status.ts. */
  readonly status: Status
  /** How an outcome ended the instance (WF-2, ADR 0018); absent unless it gave a result. */
  readonly ended?: Ending
  /**
   * The per-step tracker, one entry per definition step in definition order
   * (VT-2, S14, #244): the state of every step, the holder of the open step,
   * the condition that skipped a step and the comment that sent one back.
   */
  readonly tracker: readonly TrackerStep[]
  /** The field keys the current step makes visible, in definition order (FM-3, FM-2). */
  readonly visible: readonly string[]
  /** The field keys the actor may edit on the current step (FM-3, FM-2); empty when the actor is not an assignee. */
  readonly editable: readonly string[]
  /** The field keys the current step requires, after its rules (FM-2). */
  readonly required: readonly string[]
  /** The section keys the current step shows collapsed, after its rules (FM-1, FM-2). */
  readonly collapsed: readonly string[]
  /** The values the instance holds, restricted to the visible field keys (FM-3, FM-7). */
  readonly values: Readonly<Record<string, JsonValue>>
  /** The signatures of the flow's signature fields, checked at this read (FM-8, ADR 0020); absent when nobody signed. */
  readonly signatures?: readonly SignatureView[]
  /**
   * The definitions of the visible fields, in definition order (FM-1, FM-3):
   * the label, the control the form renders and the options it offers. A
   * hidden field is absent, so the read decides the form exactly as it decides
   * the values.
   */
  readonly fields: readonly InstanceViewField[]
  /** What a person reads for the step of the form (ADR 0032); absent when it has no label. */
  readonly stepLabel?: string
  /** What a person reads for its outcomes (ADR 0032); an outcome without a label is absent. */
  readonly outcomeLabels?: Readonly<Record<string, string>>
  /** The sections of the form with the visible fields of each (FM-1); absent for a form of flat fields. */
  readonly sections?: readonly {
    readonly key: string
    readonly label?: string
    readonly fields: readonly string[]
  }[]
  /** The outcomes the current step offers (AC-4, WF-2); empty when it declares none. */
  readonly outcomes: readonly string[]
  /**
   * The outcomes of the current step the acting principal may choose (AC-4,
   * S02, #264): a `step.outcome:<name>` scope on the step or on the flow
   * allows that outcome and no other. The page offers these alone, so it
   * never shows a control the engine would refuse (A9, I8).
   */
  readonly allowedOutcomes: readonly string[]
  /**
   * Where the outcomes of the step lead (WF-2, ADR 0018), so the page can say
   * it and ask for a comment. Absent when every outcome goes to the next step.
   */
  readonly transitions?: Transitions
  /**
   * `deciders` when the step keeps the comments of its decisions with the
   * people who decide (VT-3, ADR 0021), so the page can say who will read one.
   * Absent when everybody who may read the instance reads them.
   */
  readonly commentReaders?: CommentReaders
  /**
   * The version of the instance that this read reflects (I5, #222). A client
   * sends it back with a completion or a claim, so a stale view is refused at
   * once rather than overwriting a newer decision.
   */
  readonly version: number
  /**
   * The definition keys before the current step, in definition order (WF-3,
   * S11). They are the steps a send back may return the instance to; empty
   * when the current step is the first or no step is open.
   */
  readonly previousSteps: readonly string[]
  /**
   * The notes on this instance that the actor may read (VT-3, WF-3, I8): the
   * send-back comment that the target step's people see, and a completion
   * comment on its step. A note of another instance, or of a step whose
   * outcome scope the actor does not hold and did not write, is absent.
   */
  readonly notes: readonly Note[]
  /**
   * Whether the instance is withdrawn or cancelled (S13, WF-4). It is absent
   * while the instance is live, and it carries the close reason beside the
   * closer and the close time so the page can show all three (MVP.md 5.4).
   */
  readonly withdrawal?: 'withdrawn' | 'cancelled'
  /** The reason that the closer gave for the close (S13, WF-4). */
  readonly closeReason?: string
  /** When the instance was closed, from the injected clock (S13, I6). */
  readonly closedAt?: number
  /** Who withdrew or cancelled the instance (S13, I14); only this actor may undo it (WF-5). */
  readonly closedBy?: ActorId
  /**
   * The end of the undo period of the close (WF-5, S13): the close time plus
   * the flow's `undoHours`, or 24 hours when the flow sets none. The page
   * offers Undo before that time; the engine refuses after it either way.
   */
  readonly undoUntil?: number
  /**
   * Whether the actor may withdraw the open instance (S13, WF-4, AC-5): only
   * its starter, and only while a task is open. The page uses it to show the
   * control; the engine still authorizes the write (A9, I8).
   */
  readonly canWithdraw: boolean
  /**
   * Whether the actor may cancel the open instance (S13, WF-4, AC-5, AC-1):
   * it holds `instance.cancel` on the flow, and a task is open. The page uses
   * it to show the control; the engine still authorizes the write (A9, I8).
   */
  readonly canCancel: boolean
  /**
   * Whether the actor may take over the current task (S10, AS-3): it is an
   * assignee of the current step, the step allows a takeover, and another
   * principal holds the task. The page uses it to show the control; the engine
   * still authorizes the write and measures the idle period (A9, I8).
   */
  readonly canTakeOver: boolean
  /**
   * Whether the actor may release the current task to the pool (WF-5, AS-2,
   * #269): the holder, or a flow owner with `task.reassign`. The page uses it
   * to show the control; the engine still authorizes the write (A9, I8).
   */
  readonly canRelease: boolean
  /** Whether the actor may reassign the current task (WF-5, #269): a flow owner with `task.reassign`. */
  readonly canReassign: boolean
  /**
   * Whether the actor may record a decision now (AS-7): the current step is a
   * group step and it waits for them. The page offers `allowedOutcomes` with
   * no claim first; the engine still authorizes the write (A9, I8).
   */
  readonly canDecide: boolean
  /**
   * The person that the actor may act for on the open task now, while they are
   * away (AS-8). `allowedOutcomes` are then the outcomes of that person. Absent
   * when the actor acts for themselves, or not at all.
   */
  readonly standsFor?: ActorId
  /**
   * The parts of the open step that wait for the actor's decision (WF-6), their
   * own or in the place of a person who is away (AS-8), in the order of the
   * step. With two of them a decision names its part. Absent when there is none.
   */
  readonly myParts?: readonly OwnPart[]
  /**
   * The one action the actor may undo now, with the end of its undo period
   * (S16, WF-5, #269); absent when there is none. The page offers Undo on it
   * until that time; the engine still decides the write (A9).
   */
  readonly undoable?: UndoableAction
  /**
   * The rebind of an open draft to a newer version (RT-6, S04): the version
   * it left, the version it is on, the values that no longer fit (kept, never
   * deleted) and the required fields of the new form it leaves empty. It is
   * present on a draft that the log moved and absent otherwise.
   */
  readonly rebound?: {
    readonly from: string
    readonly to: string
    readonly misfits: readonly Misfit[]
    readonly newRequired: readonly string[]
  }
  /**
   * When a takeover becomes available for an `after-idle` step (S10, AS-3):
   * the claim time from the log plus the step's idle period. It is absent for
   * `always` and `never`, and while no holder has a claim.
   */
  readonly takeoverAvailableAt?: number
  /**
   * What agents prepared for the open step (AG-4), for the people who can take
   * the task; absent for anybody else and when there is none.
   */
  readonly prepared?: readonly PreparedDecision[]
}

/**
 * How an outcome ended an instance (ADR 0018): the result, who chose it, where
 * and why. Everyone who may read the instance reads the comment, as they read
 * the reason of a cancellation.
 */
export type Ending = {
  readonly result: string
  readonly step: string
  readonly outcome: string
  readonly by?: ActorId
  /** The person that they stood in for (AS-8). */
  readonly standsFor?: ActorId
  readonly at: number
  readonly comment?: string
}

/**
 * Project the log into one instance (#76, I4, I6, DF-2). It folds the events
 * whose payload carries `instanceId`, in log order, and answers undefined when
 * the log holds no start for that instance. The projection needs the definition
 * that the instance is pinned to (DF-2) to advance a completed step, so it
 * reads the version back from the log by the content hash that the start
 * records; a log that holds the instance but not that version gives undefined,
 * so the fold never guesses a transition. It is pure and deterministic (I6),
 * and events of another instance never affect the result.
 */
export function instanceOf(log: Log, instanceId: string): ProjectedInstance | undefined {
  const own = eventsOfInstance(log, instanceId)
  const start = own.find((event) => event.type === INSTANCE_STARTED)
  if (start === undefined) return undefined
  const definitionVersion = stringField(start.payload, 'definitionVersion')
  const pinned = publishedByHash(log, definitionVersion)
  if (pinned === undefined) return undefined
  // An undone action is folded out (S16, D6, I4): the event it covers no
  // longer changes the instance, but it keeps the version it advanced, and the
  // compensating event advances it once more, so the counter stays monotonic
  // and a view read before the undo is stale after it (I5).
  const undone = undoneSeqs(own)
  let instance = started(start, instanceId)
  let definition = pinned.definition
  for (const event of own) {
    if (event === start) continue
    if (event.type === EVENT_UNDONE || undone.has(event.seq)) {
      instance = advanced(event.type === EVENT_UNDONE ? settled(instance, event) : instance)
      continue
    }
    instance = fold(instance, event, definition, log)
    if (event.type === DRAFT_REBOUND) {
      // The draft is on another version now, whose steps the later events enter.
      definition = publishedByHash(log, instance.definitionVersion)?.definition ?? definition
    }
  }
  return instance
}

/**
 * Read the instance as one actor and the current step see it (#76, FM-2, FM-3,
 * FM-7, VT-4, I8, #194, AS-4). The engine authorizes the read with the same
 * rule as a status read (mayRead): the starter, an assignee, or a principal
 * that holds `instance.read` on the flow. An actor that may not read the
 * instance answers undefined, which the API serves as 403. The view then holds
 * the field keys the rules of the current step make visible and required, the
 * section keys they collapse, the field keys the actor may edit, and the values
 * restricted to the visible keys. When the caller gives the resolver it reads
 * the directory through, the engine refreshes the live targets (a group or a
 * team) before it authorizes and before it computes the editable keys, so a
 * member who joined after the task was created is an assignee, while a dynamic
 * target keeps the members the instance recorded (AS-4, I13); an absent
 * resolver uses the recorded members as they are. It is pure and deterministic
 * (I6); it reads no clock, no random source and no I/O.
 */
export function readInstance(
  actor: ActorId,
  instance: ProjectedInstance,
  context: StatusContext,
  resolve?: TargetResolver
): InstanceView | undefined {
  const key = instance.currentStep ?? lastStepOf(instance, context)
  const view = viewForStep(actor, instance, context, key, resolve, true)
  if (view === undefined || instance.currentStep !== undefined) return view
  // A closed instance keeps its form and takes nothing more.
  return { ...view, editable: [], required: [], outcomes: [], allowedOutcomes: [] }
}

/**
 * The step that a closed instance shows (#290, FM-7): the last one that it
 * entered, with that step's rules (FM-2, FM-3). Whoever
 * had that step reads it, and anybody else reads the last step that was theirs
 * (ADR 0021).
 */
function lastStepOf(instance: ProjectedInstance, context: StatusContext): string | undefined {
  return trackerOf(instance, context.definition, context.log).findLast(
    (step) => step.startAt !== undefined && step.state !== 'skipped'
  )?.key
}

/**
 * Read the instance as one actor and one earlier or current step see it (OU-1,
 * FM-3, FM-7, I8). The authorization is the same `mayRead` rule as the
 * instance read, so a principal that may not read the instance answers
 * undefined. The form is the named definition step with the instance's values
 * and the same rules; the status, the tracker and the history stay the
 * instance's current state (I4). The caller names a step that the pinned
 * definition has; an absent step renders no form, and neither does a step that
 * the actor never had (`mayReadStep`, ADR 0021).
 */
export function readInstanceStep(
  actor: ActorId,
  instance: ProjectedInstance,
  context: StatusContext,
  stepKey: string | undefined,
  resolve?: TargetResolver
): InstanceView | undefined {
  return viewForStep(actor, instance, context, stepKey, resolve)
}

/**
 * The words of the step that is asked for, and the sections of the shown form
 * that still have a field to show (FM-1, FM-3, ADR 0032).
 */
function labelsOf(
  step: FlowStep | undefined,
  formStep: FlowStep | undefined,
  visible: readonly string[]
): Pick<InstanceView, 'stepLabel' | 'outcomeLabels' | 'sections'> {
  if (step === undefined) return {}
  const sections = formStep?.sections
    ?.map(({ key, label, fields }) => ({
      key,
      ...(label === undefined ? {} : { label }),
      fields: fields.map((field) => field.key).filter((field) => visible.includes(field)),
    }))
    .filter(({ fields }) => fields.length > 0)
  return {
    ...(step.label === undefined ? {} : { stepLabel: step.label }),
    ...(step.outcomeLabels === undefined ? {} : { outcomeLabels: step.outcomeLabels }),
    ...(sections === undefined ? {} : { sections }),
  }
}

/** Whether an actor may read the form of one step of an instance (ADR 0021, OU-1, I8). */
export function mayReadStep(
  actor: ActorId,
  instance: ProjectedInstance,
  context: StatusContext,
  stepKey: string,
  resolve?: TargetResolver
): boolean {
  const current =
    resolve === undefined ? instance : refreshLive(instance, resolve, context.definition)
  return visibleSteps(actor, current, context).some((step) => step.key === stepKey)
}

/**
 * The shared read of one step's form with the instance's status and history. A
 * person who never had the step reads none of its fields (ADR 0021): the form
 * is empty, or with `orOwn` it is the last step that was theirs.
 */
function viewForStep(
  actor: ActorId,
  instance: ProjectedInstance,
  context: StatusContext,
  formStepKey: string | undefined,
  resolve?: TargetResolver,
  orOwn = false
): InstanceView | undefined {
  const current =
    resolve === undefined ? instance : refreshLive(instance, resolve, context.definition)
  if (!mayRead(actor, current, context)) return undefined
  const asked = stepOf(context.definition, formStepKey)
  const own = visibleSteps(actor, current, context)
  const formStep =
    own.find((step) => step.key === asked?.key) ??
    (orOwn && asked !== undefined ? own.at(-1) : undefined)
  const currentStep = stepOf(context.definition, current.currentStep)
  const standing = actsFor(current, actor)
  let visible: readonly string[] = []
  let editable: readonly string[] = []
  let required: readonly string[] = []
  let collapsed: readonly string[] = []
  let fields: readonly InstanceViewField[] = []
  let outcomes: readonly string[] = []
  let allowedOutcomes: readonly string[] = []
  if (formStep !== undefined) {
    // To read is not to decide: a question of the step that nobody answered yet
    // is null here, so a draft without answers opens. A decision stays strict.
    // A rule may read a field that the reader's part does not show (WF-6).
    const whole = stepOf(context.definition, formStep.key) ?? formStep
    const open = Object.fromEntries(fieldKeys(whole).map((key) => [key, null]))
    // A stand-in works on the open step as the person who is away does (AS-8).
    const as = formStep.key === currentStep?.key ? (standing?.person ?? actor) : actor
    const state = evaluateRules(formStep, { ...open, ...current.values }, as)
    visible = fieldKeys(formStep).filter(
      (key) => state.fields[key].visible && !state.fields[key].skipped
    )
    // The form of an earlier step takes nothing while another one is open.
    if (formStep.key === asked?.key) {
      editable = editableKeys(as, current, formStep).filter((key) => !state.fields[key].locked)
      required = fieldKeys(formStep).filter((key) => state.fields[key].required)
    }
    collapsed = (formStep.sections ?? [])
      .filter((section) => state.sections[section.key].collapsed)
      .map((section) => section.key)
    fields = fieldsOf(formStep)
      .filter((field) => visible.includes(field.key))
      .map((field) => ({
        key: field.key,
        control: field.control,
        ...(field.label === undefined ? {} : { label: field.label }),
        ...(field.help === undefined ? {} : { help: field.help }),
        ...(field.currency === undefined ? {} : { currency: field.currency }),
        ...(field.statement === undefined ? {} : { statement: field.statement }),
        ...(field.options === undefined ? {} : { options: [...field.options] }),
      }))
  }
  // The outcomes say what can happen next, not what somebody wrote.
  if (asked !== undefined) {
    outcomes = asked.outcomes ?? []
    const resource = `flow:${context.flow}/step:${asked.key}`
    const places = asked === currentStep ? standingsOf(current, actor) : []
    // With parts, a person can have a decision of their own beside one in the
    // place of somebody else (WF-6, AS-8). Without parts it is one or the other.
    const stood = standing !== undefined || asked.parts !== undefined ? places : []
    const own = standing === undefined || asked !== currentStep
    allowedOutcomes = outcomes.filter(
      (outcome) =>
        stood.some((one) => one.outcomes.includes(outcome)) ||
        (own && authorize(context.grants, `step.outcome:${outcome}`, resource))
    )
  }
  // Whatever a value holds at the key of a signature field, it is no signature.
  const signs = signatureKeys(context.definition)
  const reads = fieldReader(actor, current, context)
  const signatures = signatureViews(actor, current, context.definition, reads)
  const takeover = takeoverView(current, actor, currentStep, context.log)
  const tracker = readableTracker(actor, current, context, reads)
  const prepared = preparedFor(actor, current, context, reads)
  return {
    instanceId: current.instanceId,
    status: status(current, context.definition, context.log, tracker),
    ...endedView(current, context.log),
    tracker,
    visible,
    editable,
    required,
    collapsed,
    values: restrict(
      current.values,
      visible.filter((key) => !signs.has(key))
    ),
    ...(signatures.length === 0 ? {} : { signatures }),
    fields,
    outcomes,
    allowedOutcomes,
    ...labelsOf(asked, formStep, visible),
    ...(asked?.transitions === undefined ? {} : { transitions: asked.transitions }),
    ...(asked?.commentReaders === undefined ? {} : { commentReaders: asked.commentReaders }),
    version: current.version ?? 0,
    previousSteps: stepsBefore(context.definition, current.currentStep),
    notes: visibleNotes(
      actor,
      instanceNotes(context.log, current.instanceId),
      context,
      current.starter,
      standsOn(actor, current)
    ),
    ...(current.withdrawal === undefined ? {} : { withdrawal: current.withdrawal }),
    ...(current.closeReason === undefined ? {} : { closeReason: current.closeReason }),
    ...(current.closedAt === undefined ? {} : { closedAt: current.closedAt }),
    ...(current.closedBy === undefined ? {} : { closedBy: current.closedBy }),
    ...(current.closedAt === undefined
      ? {}
      : {
          undoUntil:
            current.closedAt + (context.definition.undoHours ?? DEFAULT_UNDO_HOURS) * 3_600_000,
        }),
    canWithdraw: canWithdraw(actor, current),
    canCancel: canCancel(current, context),
    ...takeover,
    canRelease: canRelease(actor, current, context),
    canReassign: open(current) && isFlowOwner(context),
    canDecide: canDecide(actor, current),
    ...(standing === undefined ? {} : { standsFor: standing.person }),
    ...ownParts(actor, current, currentStep, context),
    ...undoableView(actor, current, context),
    ...reboundView(current, context.log),
    ...(prepared.length === 0 ? {} : { prepared }),
  }
}

/** The ending of the view (ADR 0018): the standing completion that gave the result. */
function endedView(instance: ProjectedInstance, log: Log): { readonly ended?: Ending } {
  const { result } = instance
  if (result === undefined) return {}
  const own = log.filter((event) => event.payload.instanceId === instance.instanceId)
  const event = standingEvents(own).findLast((one) => one.type === STEP_COMPLETED)
  if (event === undefined) return {}
  const comment = optionalString(event.payload.comment)
  const standsFor = standsForOf(event)
  return {
    ended: {
      result,
      step: stringField(event.payload, 'step'),
      outcome: stringField(event.payload, 'outcome'),
      ...(event.actor === undefined ? {} : { by: event.actor }),
      ...(standsFor === undefined ? {} : { standsFor }),
      at: event.at,
      ...(comment === undefined ? {} : { comment }),
    },
  }
}

/** Whether the actor may release the task (WF-5, AS-2, #269): the holder or a flow owner, while someone holds it. */
function canRelease(actor: ActorId, instance: ProjectedInstance, context: StatusContext): boolean {
  if (!open(instance) || instance.holder === undefined) return false
  return instance.holder === actor || isFlowOwner(context)
}

/** Whether the current group step waits for the actor's decision (AS-7). */
function canDecide(actor: ActorId, instance: ProjectedInstance): boolean {
  const round = currentRound(instance)
  if (round === undefined || !open(instance)) return false
  return pendingOf(round).includes(actor) || standingOf(instance, actor) !== undefined
}

/** The parts of the open step that the actor may decide on now (WF-6, AS-8). */
function ownParts(
  actor: ActorId,
  instance: ProjectedInstance,
  step: FlowStep | undefined,
  context: StatusContext
): Pick<InstanceView, 'myParts'> {
  if (step?.parts === undefined || !canDecide(actor, instance)) return {}
  const resource = `flow:${context.flow}/step:${step.key}`
  const standings = standingsOf(instance, actor)
  const myParts = seatsWaiting(instance, actor).map((seat): OwnPart => {
    const { part, standsFor } = seat
    const theirs = outcomesOf(seat, standings)
    return {
      key: part,
      allowedOutcomes: (step.outcomes ?? []).filter(
        (outcome) =>
          theirs?.includes(outcome) ??
          authorize(context.grants, `step.outcome:${outcome}`, resource)
      ),
      ...(standsFor === undefined ? {} : { standsFor }),
    }
  })
  return { myParts }
}

/** The open step that an actor has in the place of another person (AS-8). */
function standsOn(actor: ActorId, instance: ProjectedInstance): string | undefined {
  return standingOf(instance, actor) === undefined ? undefined : instance.currentStep
}

/**
 * The tracker as one actor may read it (VT-2, VT-3, I8). The comment of a
 * decision and the comment that sent a step back are notes on their step, so
 * they follow the rule of the notes: the starter reads the state of a step
 * that went back between the others, and not what they wrote to each other
 * (S14). A coming step that the answers leave out says so only to a person who
 * may read those answers, so the path tells nobody more than the form does.
 */
function readableTracker(
  actor: ActorId,
  instance: ProjectedInstance,
  context: StatusContext,
  reads: (field: string) => boolean
): readonly TrackerStep[] {
  const { starter } = instance
  const notes = visibleNotes(
    actor,
    instanceNotes(context.log, instance.instanceId),
    context,
    starter,
    standsOn(actor, instance)
  )
  const known = Object.fromEntries(
    Object.entries(instance.values ?? {}).filter(([key]) => reads(key))
  )
  return trackerOf(instance, context.definition, context.log, known).map((tracked) => {
    const { comment: reason, ...bare } = tracked
    const readable =
      reason === undefined ||
      notes.some((note) => note.step === tracked.key && note.comment === reason)
    const step = readable ? tracked : bare
    if (step.decisions === undefined) return step
    const decisions = step.decisions.map((decision) => {
      const { comment, ...rest } = decision
      if (comment === undefined) return decision
      const note = { step: step.key, actor: decision.actor, comment }
      const read = visibleNotes(actor, [note], context, starter, standsOn(actor, instance))
      return read.length > 0 ? decision : rest
    })
    return { ...step, decisions }
  })
}

/** Whether the actor owns the flow (`task.reassign`, MVP.md 5.6). */
function isFlowOwner(context: StatusContext): boolean {
  return authorize(context.grants, 'task.reassign', `flow:${context.flow}`)
}

/** The undoable action of the view (S16, WF-5, #269), when the actor has one. */
function undoableView(
  actor: ActorId,
  instance: ProjectedInstance,
  context: StatusContext
): { readonly undoable?: UndoableAction } {
  const undoable = undoableAction(instance, actor, {
    flow: context.flow,
    definition: context.definition,
    log: context.log,
    grants: context.grants,
  })
  return undoable === undefined ? {} : { undoable }
}

/**
 * The activity of a private draft (VT-4, D1, #269): its state, its starter
 * and the time of its newest event, and never a value. A reader of the flow
 * who may not read the draft sees this much, so "In progress by Sam, last
 * active 2 minutes ago" needs no access to the contents. Pure (I6).
 */
export function draftActivity(
  instance: ProjectedInstance,
  log: Log
): { readonly state: 'draft'; readonly starter?: ActorId; readonly lastActivityAt?: number } {
  const own = log.filter((event) => event.payload.instanceId === instance.instanceId)
  const last = own[own.length - 1]
  return {
    state: 'draft',
    ...(instance.starter === undefined ? {} : { starter: instance.starter }),
    ...(last === undefined ? {} : { lastActivityAt: last.at }),
  }
}

/**
 * The newest rebind of an open draft (RT-6, S04), read from the log: absent
 * once the draft is submitted, because the author then acted on the version
 * the form showed.
 */
function reboundView(
  instance: ProjectedInstance,
  log: Log
): { readonly rebound?: InstanceView['rebound'] } {
  if (instance.submitted !== false) return {}
  const event = log.findLast(
    (candidate) =>
      candidate.type === DRAFT_REBOUND && candidate.payload.instanceId === instance.instanceId
  )
  if (event === undefined) return {}
  return {
    rebound: {
      from: stringField(event.payload, 'from'),
      to: stringField(event.payload, 'definitionVersion'),
      misfits: Array.isArray(event.payload.misfits) ? (event.payload.misfits as Misfit[]) : [],
      newRequired: Array.isArray(event.payload.newRequired)
        ? (event.payload.newRequired as string[])
        : [],
    },
  }
}

/**
 * The takeover fields of the view (S10, AS-3). The step allows a takeover when
 * it sets `always` or `after-idle`, and the actor may take it over when it is
 * an assignee of the current step and another principal holds the task. For
 * `after-idle` the view also carries the time the idle period ends, measured
 * from the holder's claim event on the log; `always` and `never` have no such
 * time. It is pure and deterministic (I6): it reads no clock.
 */
function takeoverView(
  instance: ProjectedInstance,
  actor: ActorId,
  step: FlowStep | undefined,
  log: Log
): { readonly canTakeOver: boolean; readonly takeoverAvailableAt?: number } {
  if (step === undefined) return { canTakeOver: false }
  const idle = takeoverIdleMs(step)
  if (idle === undefined) return { canTakeOver: false }
  const holder = instance.holder
  const canTakeOver =
    holder !== undefined &&
    holder !== actor &&
    instance.assignees.some(
      (assignee) => assignee.step === step.key && assignee.members.includes(actor)
    )
  const claimedAt =
    holder === undefined ? undefined : claimTimeOf(log, instance.instanceId, step.key, holder)
  return {
    canTakeOver,
    ...(idle === 0 || claimedAt === undefined ? {} : { takeoverAvailableAt: claimedAt + idle }),
  }
}

/**
 * Re-resolve the live targets of an instance through the caller's resolver
 * (AS-4): a group or a team is read again, while a dynamic target keeps the
 * members the instance recorded (I13). The read's resolver is the engine's
 * injected directory seam (I6); `refreshAssignees` (resolve.ts) is the same
 * refresh over a raw membership. The deciders of a group step stay as they
 * resolved at its entry (AS-7, ADR 0017).
 */
export function refreshLive<T extends Instance>(
  instance: T,
  resolve: TargetResolver,
  definition: FlowDefinition
): T {
  return {
    ...instance,
    assignees: instance.assignees.map((assignee) =>
      isLiveTarget(assignee.target) &&
      groupCompletionOf(stepOf(definition, assignee.step)) === undefined
        ? { ...assignee, members: resolve(assignee.target) }
        : assignee
    ),
  }
}

/** The instance that a start event records (#187, I13), before any later event. */
function started(event: Event, instanceId: string): ProjectedInstance {
  const payload = event.payload
  return {
    instanceId,
    flow: stringField(payload, 'flow'),
    definitionVersion: stringField(payload, 'definitionVersion'),
    assignees: readAssignees(payload.assignees),
    connectorCalls: [],
    values: readValues(payload.values),
    starter: optionalString(payload.starter),
    currentStep: optionalString(payload.currentStep),
    ...(optionalString(payload.queue) === undefined
      ? {}
      : { queue: optionalString(payload.queue) }),
    submitted: false,
    version: 0,
  }
}

/**
 * Fold one later event of the instance into its state (#76, I4). Only the event
 * types that act on an instance appear on the filtered log, and the fold
 * mirrors the state transition that the write path recorded, so the projection
 * and the write path cannot disagree.
 */
function fold(
  instance: ProjectedInstance,
  event: Event,
  definition: FlowDefinition,
  log: Log
): ProjectedInstance {
  switch (event.type) {
    case INSTANCE_SUBMITTED: {
      // The submit completes the request form and routes the instance (ADR
      // 0014, WF-1, I13): it enters the next step with the assignees the
      // engine resolved, or is done, and the version advances as every
      // accepted action does (I5). An older submit without a route only marks
      // the instance submitted.
      const values = readValues(event.payload.values)
      const routed = 'currentStep' in event.payload || event.payload.done === true
      const marked: ProjectedInstance = {
        ...withSignatures(instance, event.payload.signatures),
        submitted: true,
        ...(values === undefined ? {} : { values }),
      }
      if (!routed) return marked
      const entered = optionalAssignees(event.payload.assignees)
      const moved: ProjectedInstance = advanced({
        ...marked,
        holder: undefined,
        currentStep: optionalString(event.payload.currentStep),
        done: event.payload.done === true,
        queue: optionalString(event.payload.queue),
      })
      return entered === undefined
        ? moved
        : enterRound(
            recordAssignees(moved, entered),
            stepOf(definition, moved.currentStep),
            readSkippedParts(event.payload.skippedParts)
          )
    }
    case DRAFT_REBOUND:
      // The draft moved to a newer published version (RT-6, S04); its values
      // stay as they are (A7), and the version counter does not advance.
      return { ...instance, definitionVersion: stringField(event.payload, 'definitionVersion') }
    case DRAFT_EDITED: {
      // The starter changed the values the draft holds (ADR 0014, RT-3); the
      // version does not advance, so a stream of edits never conflicts.
      const values = readValues(event.payload.values)
      return values === undefined
        ? instance
        : { ...instance, values: { ...instance.values, ...values } }
    }
    case STEP_CLAIMED:
      return advanced({
        ...instance,
        holder: optionalString(event.payload.holder),
        queue: undefined,
      })
    case STEP_COMPLETED: {
      // The completion records the route it decided (WF-1, I4); an older
      // event without it advances to the next step in definition order.
      const recorded = 'currentStep' in event.payload || event.payload.done === true
      const next = recorded
        ? optionalString(event.payload.currentStep)
        : nextStep(definition, stringField(event.payload, 'step'))?.key
      const entered = optionalAssignees(event.payload.assignees)
      // What the step captured joins the values the instance holds (FM-7), so
      // a later step and the PDF read it and a skip condition sees it (WF-1).
      const captured = readValues(event.payload.values)
      // On a group step the actor's decision closed it, unless the directory
      // did because the set of deciders changed (AS-7, ADR 0017).
      const last = event.payload.decision === false ? undefined : decisionOf(event)
      const step = stringField(event.payload, 'step')
      const moved: ProjectedInstance = advanced({
        ...withSignatures(
          withStoodIn(closeRound(instance, step, last), event.actor, step, event.payload.standsFor),
          event.payload.signatures
        ),
        ...(captured === undefined ? {} : { values: { ...instance.values, ...captured } }),
        ...withCaptured(instance, captured),
        holder: undefined,
        currentStep: next,
        done: next === undefined,
        ...(typeof event.payload.result === 'string' ? { result: event.payload.result } : {}),
        queue: optionalString(event.payload.queue),
      })
      return entered === undefined
        ? moved
        : enterRound(
            recordAssignees(moved, entered),
            stepOf(definition, next),
            readSkippedParts(event.payload.skippedParts)
          )
    }
    case STEP_DECIDED: {
      const round = currentRound(instance)
      const step = instance.currentStep
      const decision = decisionOf(event)
      if (round === undefined || step === undefined || decision === undefined) return instance
      const decided = withStoodIn(instance, event.actor, step, event.payload.standsFor)
      return advanced(withRound(decided, step, withDecision(round, decision)))
    }
    case DECIDER_REMOVED: {
      const round = currentRound(instance)
      const step = instance.currentStep
      const gone = optionalString(event.payload.decider)
      if (round === undefined || step === undefined || gone === undefined) return instance
      return advanced({
        ...withRound(instance, step, withDeciders(round, { remove: gone })),
        queue: optionalString(event.payload.queue),
      })
    }
    case STEP_TAKEN_OVER:
      return advanced({ ...instance, holder: optionalString(event.payload.to), queue: undefined })
    case TASK_RELEASED:
      return advanced({ ...instance, holder: undefined })
    case TASK_REASSIGNED: {
      // The named principal holds the task and joins the step's assignees
      // (WF-5, AS-2), so the read and the completion authorize them.
      return reassigned(
        instance,
        stringField(event.payload, 'step'),
        optionalString(event.payload.to),
        optionalString(event.payload.from),
        readAssignees(event.payload.assignees),
        optionalString(event.payload.part)
      )
    }
    case STEP_SENT_BACK:
      return sentBack(instance, event, definition)
    case INSTANCE_WITHDRAWN:
      return advanced(closed(instance, event, 'withdrawn'))
    case INSTANCE_CANCELLED:
      return advanced(closed(instance, event, 'cancelled'))
    case INSTANCE_UNDONE:
      return advanced(reopened(instance, event))
    case TIMER_FIRED:
      return escalated(instance, event, log)
    case CONNECTOR_CALL:
      return recorded(instance, event)
    default:
      return instance
  }
}

/**
 * The event type of a recorded connector call, as a literal: timeline.ts
 * imports the action modules that import this projection (an ESM cycle),
 * and the event types are a public surface (MVP.md 9.1), so the literal
 * cannot drift.
 */
const CONNECTOR_CALL = 'connector.called@1'

/**
 * Fold the worker's record of a connector call into the instance's calls
 * (I13, A2, S16, #256): an undo of an action reads them to mark the side
 * effects that already occurred as "Already sent" rather than reverse them.
 * The version does not advance: a record changes no step state (I5). A
 * record that does not name an operation, a time and an outcome is not a
 * call and folds nothing.
 */
function recorded(instance: ProjectedInstance, event: Event): ProjectedInstance {
  const { operation, time, outcome } = event.payload
  if (typeof operation !== 'string' || typeof time !== 'number' || typeof outcome !== 'string') {
    return instance
  }
  return {
    ...instance,
    connectorCalls: [...instance.connectorCalls, { operation, time, outcome }],
  }
}

/**
 * The instance after one accepted action (I5, #191): the version counter
 * advances by one, exactly as every write-path action advances it (`version +
 * 1`). A draft edit is the one state change that does not advance it.
 */
function advanced(instance: ProjectedInstance): ProjectedInstance {
  return { ...instance, version: (instance.version ?? 0) + 1 }
}

/**
 * Fold an escalation firing: the targets that the escalation adds join the
 * assignees of its step without removing the current owner (SE-4, I4). The
 * targets resolve through the team membership that the log holds up to the
 * firing, so a read and a rebuild reproduce the same principals (I4, I6). The
 * version does not advance: a timer firing changes no step state and the write
 * path advances the counter only for the actions that do (I5).
 */
function escalated(instance: ProjectedInstance, event: Event, log: Log): ProjectedInstance {
  const step = optionalString(event.payload.step)
  if (step === undefined) return instance
  // The worker records the resolved targets on the event (fireDueTimers), so a
  // group add replays from the log. An older event without that field folds
  // the labels through the team membership as before.
  const recorded = escalationAssigneesOfEvent(event)
  const labels = escalationAddsOfEvent(event)
  if (recorded === undefined && labels.length === 0) return instance
  const membership = teamMembership(log.filter((candidate) => candidate.seq <= event.seq))
  const part = optionalString(event.payload.part)
  const added = recorded ?? assigneesAddedBy(step, labels, membership, part)
  const joined = { ...instance, assignees: mergeAssignees(instance.assignees, added) }
  const round = step === instance.currentStep ? currentRound(instance) : undefined
  // A step that reached nobody now has somebody, so it leaves the queue (I10, AS-5).
  const reached = added.some((entry) => entry.members.length > 0)
  if (round === undefined) {
    return step === instance.currentStep && reached ? { ...joined, queue: undefined } : joined
  }
  // On a group step they join the deciders (AS-7, ADR 0017).
  const next = withDeciders(round, {
    add: added.flatMap((entry) => entry.members),
    ...(part === undefined ? {} : { part }),
  })
  return withRound({ ...joined, queue: isShort(next) ? UNROUTABLE_QUEUE : undefined }, step, next)
}

/**
 * Fold a send back: the instance revisits the target step, and it records the
 * next revision (WF-3). A send back to the request form, the first step,
 * makes the instance a draft again (ADR 0014): the starter corrects it and
 * submits it again, and the submit validates, routes and notifies as before.
 */
function sentBack(
  instance: ProjectedInstance,
  event: Event,
  definition: FlowDefinition
): ProjectedInstance {
  const to = stringField(event.payload, 'to')
  const revisions = { ...(instance.revisions ?? {}) }
  const revision = event.payload.revision
  if (typeof revision === 'number') revisions[to] = revision
  const entered = optionalAssignees(event.payload.assignees)
  const from = optionalString(event.payload.from) ?? ''
  const moved: ProjectedInstance = advanced({
    ...withStoodIn(
      closeRound(
        instance,
        from,
        decisionOf(event, optionalString(event.payload.outcome) ?? SEND_BACK_OUTCOME)
      ),
      event.actor,
      from,
      event.payload.standsFor
    ),
    currentStep: to,
    holder: undefined,
    queue: optionalString(event.payload.queue),
    revisions,
    ...(definition.steps[0]?.key === to ? { submitted: false } : {}),
  })
  return entered === undefined
    ? moved
    : enterRound(
        recordAssignees(moved, entered),
        stepOf(definition, to),
        readSkippedParts(event.payload.skippedParts)
      )
}

/** The decision that an event records on a group step (AS-7); undefined when it names no actor or outcome. */
function decisionOf(
  event: Event,
  outcome = optionalString(event.payload.outcome)
): Decision | undefined {
  if (event.actor === undefined || outcome === undefined) return undefined
  const comment = optionalString(event.payload.comment)
  const standsFor = standsForOf(event)
  const part = optionalString(event.payload.part)
  return {
    actor: event.actor,
    ...(standsFor === undefined ? {} : { standsFor }),
    ...(part === undefined ? {} : { part }),
    outcome,
    ...(comment === undefined ? {} : { comment }),
    at: event.at,
  }
}

/** Fold a withdraw or a cancel: it closes the task and records what the undo restores (WF-4, WF-5). */
function closed(
  instance: ProjectedInstance,
  event: Event,
  kind: 'withdrawn' | 'cancelled'
): ProjectedInstance {
  return {
    ...instance,
    currentStep: undefined,
    holder: undefined,
    queue: undefined,
    withdrawal: kind,
    previousStep: optionalString(event.payload.step),
    previousHolder: optionalString(event.payload.holder),
    closedAt: event.at,
    closedBy: event.actor,
    closeReason: optionalString(event.payload.reason),
  }
}

/** Fold the undo of a withdraw or a cancel: it restores the previous step and holder (WF-5, I4). */
function reopened(instance: ProjectedInstance, event: Event): ProjectedInstance {
  const open: ProjectedInstance = {
    ...instance,
    currentStep: optionalString(event.payload.step),
    holder: optionalString(event.payload.holder),
    queue: undefined,
    withdrawal: undefined,
    previousStep: undefined,
    previousHolder: undefined,
    closedAt: undefined,
    closedBy: undefined,
    closeReason: undefined,
  }
  // The queue follows from the people who are still there (I10, AS-5).
  return settled({ ...open, queue: queueOf(open) }, event)
}

/**
 * Fold what an undo found at the step that it opened (reopen.ts, ID-5, I10): the
 * people who left are no deciders and hold nothing, and a step that nobody can
 * complete is Unroutable. An older event says neither and changes nothing.
 */
function settled(instance: ProjectedInstance, event: Event): ProjectedInstance {
  const { left: gone } = event.payload
  const left: readonly unknown[] = Array.isArray(gone) ? gone : []
  const step = instance.currentStep
  const round = currentRound(instance)
  const queue = optionalString(event.payload.queue) ?? instance.queue
  if (step === undefined) return instance
  if (round === undefined) {
    const kept = left.includes(instance.holder) ? undefined : instance.holder
    return { ...instance, queue, holder: kept }
  }
  const people = round.deciders
    .filter((person) => left.includes(person))
    .reduce((held, remove) => withDeciders(held, { remove }), round)
  return withRound({ ...instance, queue }, step, people)
}

/**
 * Whether an actor may withdraw the open instance (S13, WF-4, AC-5): only its
 * starter, and only while a task is open. The engine still authorizes the
 * write; this answer only lets the page show the control (A9, I8).
 */
function canWithdraw(actor: ActorId, instance: ProjectedInstance): boolean {
  return open(instance) && instance.starter === actor
}

/**
 * Whether an actor may cancel the open instance (S13, WF-4, AC-5, AC-1): it
 * holds `instance.cancel` on the flow, and a task is open. The engine still
 * authorizes the write; this answer only lets the page show the control (A9,
 * I8).
 */
function canCancel(instance: ProjectedInstance, context: StatusContext): boolean {
  return open(instance) && authorize(context.grants, 'instance.cancel', `flow:${context.flow}`)
}

/** Whether a task is open on the instance: no close marker and a current step (WF-4). */
function open(instance: ProjectedInstance): boolean {
  return instance.withdrawal === undefined && instance.currentStep !== undefined
}

/**
 * The definition keys before the current step, in definition order (WF-3). An
 * absent or unknown current step has no earlier step to return to.
 */
function stepsBefore(definition: FlowDefinition, current: string | undefined): readonly string[] {
  if (current === undefined) return []
  const index = definition.steps.findIndex((step) => step.key === current)
  return index <= 0 ? [] : definition.steps.slice(0, index).map((step) => step.key)
}

/**
 * The notes that this instance's own events record (I4, VT-3). The read of one
 * instance never shows another instance's note, whatever scope the actor
 * holds; the caller then narrows by `visibleNotes` (I8).
 */
function instanceNotes(log: Log, instanceId: string): readonly Note[] {
  return notesOf(standingEvents(log.filter((event) => event.payload.instanceId === instanceId)))
}

/** The step of the definition that the instance is on (WF-1); absent when no step is open. */
function stepOf(definition: FlowDefinition, key: string | undefined): FlowStep | undefined {
  if (key === undefined) return undefined
  return definition.steps.find((step) => step.key === key)
}

/** Every field key of a step in definition order (FM-1): its flat fields or its sections' fields. */
function fieldKeys(step: FlowStep): readonly string[] {
  if (step.fields !== undefined) return step.fields.map((field) => field.key)
  return (step.sections ?? []).flatMap((section) => section.fields.map((field) => field.key))
}

/**
 * The values that the instance holds, restricted to a set of field keys (FM-3).
 * A key the step does not make visible is absent from the result, so a field
 * the step hides never leaves the engine (I8).
 */
function restrict(
  values: Readonly<Record<string, JsonValue>> | undefined,
  keys: readonly string[]
): Readonly<Record<string, JsonValue>> {
  const restricted: Record<string, JsonValue> = {}
  if (values === undefined) return restricted
  for (const key of keys) {
    if (Object.hasOwn(values, key)) restricted[key] = values[key]
  }
  return restricted
}

/** Read the assignees that a start recorded (I13); an absent or malformed list is empty. */
function readAssignees(value: unknown): readonly Assignee[] {
  return Array.isArray(value) ? (value as readonly Assignee[]) : []
}

/**
 * Read the assignees that a transition recorded (I13); undefined when the event
 * carries none, so the fold keeps the step's earlier resolution rather than
 * inventing one.
 */
function optionalAssignees(value: unknown): readonly Assignee[] | undefined {
  return value === undefined ? undefined : readAssignees(value)
}

/** Read a values record (FM-7); an absent or malformed value is undefined. */
function readValues(value: unknown): Readonly<Record<string, JsonValue>> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return value as Readonly<Record<string, JsonValue>>
}

/** Read a required string field of a payload. */
function stringField(payload: Readonly<Record<string, unknown>>, key: string): string {
  const value = payload[key]
  if (typeof value !== 'string') {
    throw new Error(`instance: the ${key} of an instance event must be a string (I4)`)
  }
  return value
}

/** Read an optional string field of a payload; a value of another type is absent. */
function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}
