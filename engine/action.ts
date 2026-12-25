// Issue #46, S09, AS-2, AC-4, I5, I6, I8, I14, A1, A9: claim and complete a task.
// Issue #76, DX-1, #187: a claim and a completion name the instance they act
// on, so the log says which instance each step operation belongs to.
// Issue #77, FM-4, FM-2, FM-1, I1, A9: a completion re-runs the step's rules
// and validates every captured value, refusing with every error named by path.
//
// S09: the registrar task shows in the Available tab of Lee and of Ana. To
// open it claims nothing (AS-2): the first person to claim the task owns it,
// and a second claim on the same view is refused, so exactly one succeeds and
// nobody blocks (I5). The holder completes the task with an outcome, and the
// engine authorizes that outcome from the grants of the holder (AC-4, I8): a
// `step.outcome:<name>` scope allows that outcome and no other. A claim and a
// completion each carry the version of the view that they are based on, and a
// stale view is refused at once (I5). Both are attributed operations on the
// append-only log (I14), and both functions are pure and deterministic (I6):
// they read no clock, no random source and no I/O of their own.

import type { Absence } from './absence.js'
import { authorize, type Grant } from './authorize.js'
import type { Version } from './concurrency.js'
import { RuleFailed } from './condition.js'
import { callEntries } from './connector.js'
import { type FlowDefinition, type FlowStep, fieldsOf, type JsonValue } from './definition.js'
import { editableKeys } from './editable.js'
import { type FieldError, lacksAnswer, validateField } from './fields.js'
import { closeRound, currentRound, type Decision, enterRound, groupCompletionOf } from './group.js'
import { type Assignee, type Instance, recordAssignees } from './instance.js'
import {
  type ActorId,
  createOperation,
  type Log,
  type Operation,
  type OperationDeps,
} from './operation.js'
import { createOutboxOperation, type OutboxEntry } from './outbox.js'
import { refreshLiveTargets } from './resolve.js'
import { route, type TargetResolver } from './routing.js'
import { evaluateRules, type StepRuleState } from './rules.js'
import { moveBack } from './sendBack.js'
import { missingSignature, signMarks, splitMarks, withSignatures } from './signature.js'
import { type AwayOn, actsFor, stuckAlert, withStandIns, withStoodIn } from './standing.js'
import { assignmentEmails, EMAIL_CONNECTOR } from './submission.js'
import { destinationOf, REJECTED, transitionOf } from './transitions.js'
import { backRefusal, routeAfter, routeOrRefusal } from './workflow.js'

/** The versioned event type of a claim (S09, AS-2). */
export const STEP_CLAIMED = 'step.claimed@1'

/** The versioned event type of a completion (S09, WF-2). */
export const STEP_COMPLETED = 'step.completed@1'

/** The connector operation that tells the starter how an outcome ended the instance (SE-2, ADR 0018). */
export const ENDED_NOTIFICATION = 'send-ended'

/** The connector operation that tells the starter that the last step is done (SE-2, "completed"). */
export const COMPLETED_NOTIFICATION = 'send-completed'

/**
 * The result of a claim or a completion (I5, AS-2, AC-4). `accepted` says
 * whether the engine applied the transition. When it did not, the instance is
 * unchanged, `operation` is absent and `reason` says why: a stale view, an
 * actor that is not an assignee or not the holder, or an outcome that the
 * actor may not choose.
 */
export type ActionResult = {
  readonly accepted: boolean
  readonly instance: Instance
  /** The operation that records the accepted change (I14); absent when the engine refused. */
  readonly operation?: Operation
  /** Why the engine refused the action (I5, AS-2, AC-4); absent when it accepted. */
  readonly reason?: string
  /**
   * Every validation error of a refused submission, by field path (FM-4). It
   * is present only when the engine refused a completion for a validation
   * error; a refusal that `reason` names alone, such as a non-editable key
   * (FM-3), carries none.
   */
  readonly errors?: readonly FieldError[]
}

/**
 * The context that a completion needs (S09): the flow slug and the definition
 * that the instance runs on, so the engine can authorize the outcome on the
 * current step (AC-4) and advance to the next step (WF-1). `grants` are the
 * scopes that apply to the acting principal; when they are given the engine
 * authorizes the outcome from them (I8).
 */
export type CompletionContext = {
  readonly flow: string
  readonly definition: FlowDefinition
  readonly grants?: readonly Grant[]
  /**
   * The resolver that the next step resolves through (AS-1, AS-4, I13). The
   * caller builds it from the instance, so the engine records the next step's
   * assignees in the same way a start records the first step's: a group or a
   * team resolves live, and a dynamic target resolves once with a snapshot. An
   * absent resolver resolves nothing, so the operation records no assignees
   * rather than inventing a resolution.
   */
  readonly resolve?: TargetResolver
  /**
   * The flow owner that an unroutable next step alerts (I10). An absent owner
   * is the actor that completes the step, so the alert is never lost.
   */
  readonly owner?: ActorId
  /** The engine's clock for a signature (FM-8), in milliseconds; absent means the clock of the operation. */
  readonly signedAt?: number
  /** The log, which gives the request its number in a connector call (ADR 0026). */
  readonly log?: Log
  /** The absences that run now, so that a stand-in hears of the next task too (AS-8). */
  readonly away?: readonly Absence[]
}

/**
 * Claim the current step of an instance (S09, AS-2, AC-4, I5). The first
 * person to claim the task owns it, so the engine accepts the claim only when
 * the acting principal is an assignee of the current step, live through the
 * resolver when the caller gives one (AS-4), and the claim is based on the
 * current version of the log (I5). When the version is stale it
 * refuses at once and names the holder, so a second person sees that the first
 * claimed the task just now; when the principal is not an assignee it refuses
 * too. Nobody waits and the caller re-reads (I5). On acceptance the instance
 * records the holder and the operation records the claim (I14).
 */
export function claim(
  instance: Instance,
  actor: ActorId,
  expectedVersion: Version,
  deps: OperationDeps,
  resolve?: TargetResolver
): ActionResult {
  const step = instance.currentStep
  if (step === undefined) {
    return { accepted: false, instance, reason: 'the instance has no current step to claim' }
  }
  if (instance.submitted === false) {
    return { accepted: false, instance, reason: DRAFT_REFUSAL }
  }
  if (currentRound(instance) !== undefined) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: each assignee records a decision, so there is nothing to claim (AS-7)`,
    }
  }
  const version = currentVersion(instance)
  // A held task refuses a claim on any version (AS-2): it changes hands only
  // by a takeover (AS-3), a release or a reassignment.
  if (expectedVersion !== version || instance.holder !== undefined) {
    return { accepted: false, instance, reason: claimRefusal(step, instance.holder) }
  }
  // A group or a team resolves live at the claim (AS-4, #267): through the
  // resolver the caller gives, a member who joined while the task was open is
  // an assignee, as the read already shows them; the recorded snapshot stays
  // what the instance records (I13), and a dynamic target keeps it.
  const current =
    resolve === undefined
      ? instance
      : { ...instance, assignees: refreshLiveTargets(instance.assignees, resolve) }
  const standing = actsFor(current, actor)
  if (standing === undefined && !isAssignee(current, actor)) {
    return { accepted: false, instance, reason: `step ${step}: ${actor} is not an assignee` }
  }
  // A stand-in claims in the place of the person, who holds the task from then
  // on: when the period ends it is theirs, with nothing to move (AS-8).
  const holder = standing?.person ?? actor
  const claimed: Instance = { ...instance, holder, version: version + 1 }
  const operation = createOperation(
    STEP_CLAIMED,
    {
      instanceId: instance.instanceId,
      step,
      holder,
      ...(standing === undefined ? {} : { standsFor: standing.person }),
    },
    deps,
    actor
  )
  return { accepted: true, instance: claimed, operation }
}

/**
 * Complete the current step of an instance with an outcome and the values that
 * the step captured (S09, AC-4, I5, FM-7). Only the holder may complete the
 * step, and the engine refuses a completion that is based on a stale version
 * of the log at once, so a holder with a stale view re-reads and there is no
 * second completion (I5). The engine authorizes the outcome from the grants
 * that apply to the holder (AC-4, I8): the holder must hold
 * `step.outcome:<outcome>` on the step. The engine then runs the step's rules
 * again over the state the submission creates (FM-2, FM-4) and checks every
 * captured key against the step's editable keys (FM-3, FM-4, A9), refusing a
 * key the step does not make editable, naming the field, so a client cannot
 * write a field the step locks. A key whose field is skipped drops out of the
 * capture; every other captured value is validated against its control, and a
 * required field the step will hold empty is refused. The refusal names every
 * error by field path in `errors` (FM-4). On acceptance the instance advances
 * to the next step, or is marked done when the step was the last, and the
 * operation records the outcome and the captured values (FM-7, I14). When the
 * caller gives a
 * resolver, the engine also records the next step's resolved assignees (AS-4,
 * I13), exactly as a start records the first step's. An outcome may lead
 * elsewhere (WF-2, ADR 0018): to an end, to a named later step, or to an
 * earlier one, which is a send back and captures no values.
 */
export function complete(
  instance: Instance,
  actor: ActorId,
  outcome: string,
  values: Readonly<Record<string, JsonValue>>,
  expectedVersion: Version,
  context: CompletionContext,
  deps: OperationDeps,
  comment?: string
): ActionResult {
  const step = instance.currentStep
  if (step === undefined) {
    return { accepted: false, instance, reason: 'the instance has no current step to complete' }
  }
  if (instance.submitted === false) {
    return { accepted: false, instance, reason: DRAFT_REFUSAL }
  }
  if (currentRound(instance) !== undefined) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: each assignee records a decision (step.decided@1), and the last one completes the step (AS-7)`,
    }
  }
  const version = currentVersion(instance)
  if (expectedVersion !== version) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: the view is stale, refresh and retry`,
    }
  }
  const standing = actsFor(instance, actor)
  if (instance.holder !== (standing?.person ?? actor)) {
    return { accepted: false, instance, reason: `step ${step}: ${actor} does not hold the step` }
  }
  // Who the step sees: a stand-in works on the form as the person does (AS-8).
  const as = standing?.person ?? actor
  const resource = stepResource(context.flow, step)
  const mayChoose =
    standing === undefined
      ? context.grants === undefined ||
        authorize(context.grants, `step.outcome:${outcome}`, resource)
      : standing.outcomes.includes(outcome)
  if (!mayChoose) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: ${as} lacks step.outcome:${outcome} (AC-4)`,
    }
  }
  const listed = context.definition.steps.find((candidate) => candidate.key === step)?.outcomes
  if (listed !== undefined && !listed.includes(outcome)) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: ${outcome} is not an outcome of the step (WF-2)`,
    }
  }
  const said = comment?.trim() ?? ''
  const unexplained = commentRefusal(context.definition, step, outcome, said)
  if (unexplained !== undefined) return { accepted: false, instance, reason: unexplained }
  const destination = destinationOf(context.definition, step, outcome)
  if (destination.kind === 'back') {
    const stuck = backRefusal(context.definition, destination.step.key, instance.values ?? {})
    if (stuck !== undefined) return { accepted: false, instance, reason: stuck }
    return {
      accepted: true,
      ...moveBack(
        instance,
        step,
        actor,
        outcome,
        destination.step.key,
        said,
        context,
        deps,
        standing === undefined ? {} : { standsFor: standing.person }
      ),
    }
  }
  // A refusal needs no answers: what the step requires is what an approval needs.
  const refuses = destination.kind === 'end' && destination.result === REJECTED
  const definitionStep = context.definition.steps.find((candidate) => candidate.key === step)
  const editable = definitionStep === undefined ? [] : editableKeys(as, instance, definitionStep)
  const checked =
    definitionStep === undefined
      ? { captured: Object.keys(values) }
      : validateStep(definitionStep, as, instance, values, editable, refuses, actor)
  if (checked.errors !== undefined) {
    return {
      accepted: false,
      instance,
      errors: checked.errors,
      reason: `step ${step}: ${checked.reason} (FM-4)`,
    }
  }
  if (checked.reason !== undefined) {
    return { accepted: false, instance, reason: `step ${step}: ${checked.reason}` }
  }
  // A skipped key is absent from the recorded capture (FM-2, FM-7).
  const captured = capture(values, checked.captured)
  const merged = { ...instance, values: { ...instance.values, ...captured } }
  // The engine makes the signatures over the values the completion leaves (FM-8).
  const signatures =
    definitionStep === undefined
      ? {}
      : signMarks(
          merged,
          definitionStep,
          checked.marks ?? {},
          actor,
          context.signedAt ?? deps.clock(),
          outcome,
          as
        )
  // A skip condition that gives no answer refuses the completion (#296).
  const routing = routeOrRefusal(context.definition, step, merged.values, outcome)
  if ('refusal' in routing) return { accepted: false, instance, reason: routing.refusal }
  const signed = withSignatures(instance, signatures)
  const extra: Record<string, JsonValue> = {
    ...(said === '' ? {} : { comment: said }),
    ...(Object.keys(signatures).length === 0 ? {} : { signatures }),
    ...(standing === undefined ? {} : { standsFor: standing.person }),
  }
  const closed = closeStep(signed, step, actor, outcome, captured, context, deps, extra)
  return { accepted: true, ...closed }
}

/**
 * Why an outcome needs a comment that it does not have (WF-2, WF-3, ADR 0018):
 * the step requires one, or the outcome leads to an earlier step.
 */
export function commentRefusal(
  definition: FlowDefinition,
  step: string,
  outcome: string,
  comment: string
): string | undefined {
  if (comment !== '') return undefined
  const from = definition.steps.find((candidate) => candidate.key === step)
  const asks = transitionOf(from, outcome)?.comment === 'required'
  if (!asks && destinationOf(definition, step, outcome).kind !== 'back') return undefined
  return `step ${step}: ${outcome} needs a comment (WF-2)`
}

/**
 * Close the current step with an outcome and route the instance on (WF-1,
 * WF-2, I2, I4). The caller has authorized the outcome. A holder's completion
 * and the decision that closes a group step (decide.ts) share this path.
 * `extra` adds keys to the event's payload, and `last` is the decision that
 * closes the round. A skip condition that gives no answer throws `RuleFailed`,
 * so a caller asks `routeOrRefusal` first (#296).
 */
export function closeStep(
  instance: Instance,
  step: string,
  actor: ActorId,
  outcome: string,
  captured: Readonly<Record<string, JsonValue>>,
  context: CompletionContext,
  deps: OperationDeps,
  extra: Readonly<Record<string, JsonValue>> = {},
  last?: Decision
): { readonly instance: Instance; readonly operation: Operation } {
  const merged = { ...instance.values, ...captured }
  // The completion routes to the first later step whose skip condition is
  // false over the values the submission creates (WF-1, S05), and records the
  // steps it skipped with their conditions, exactly as a submit does.
  const entry = routeAfter(context.definition, step, merged, outcome)
  const next = entry.step
  // The engine routes the next step exactly as a submit routes the first one
  // (AS-4, I10, I13): a resolved step records its assignees, and a step whose
  // targets resolve to nobody records the Unroutable queue and the owner alert
  // in the same operation. A caller that gives no resolver records none, so
  // the engine never invents a resolution.
  const routed =
    next === undefined || context.resolve === undefined
      ? undefined
      : route(next, context.resolve, context.owner ?? actor, entry.skippedParts)
  const entered = routed?.assignees
  const { standing: _, ...left } = instance
  const advanced: Instance = {
    ...withStoodIn(closeRound(left, step, last), actor, step, extra.standsFor),
    // The captured values stay with the instance, as the log's fold keeps them (FM-7).
    values: merged,
    ...withCaptured(instance, captured),
    holder: undefined,
    currentStep: next?.key,
    done: next === undefined,
    ...(entry.result === undefined ? {} : { result: entry.result }),
    version: currentVersion(instance) + 1,
    // The queue of the step it left does not follow the instance (I10).
    queue: routed?.queue,
  }
  const completed =
    entered === undefined
      ? advanced
      : enterRound(recordAssignees(advanced, entered), next, entry.skippedParts)
  const change = {
    instanceId: instance.instanceId,
    step,
    outcome,
    values: captured,
    ...extra,
    // The route the completion decided (WF-1, I4): the step it entered, or
    // `done`, and the steps it skipped, so a read never recomputes it.
    ...(next === undefined ? { done: true } : { currentStep: next.key }),
    ...(entry.result === undefined ? {} : { result: entry.result }),
    skipped: entry.skipped,
    ...(entry.skippedParts === undefined ? {} : { skippedParts: entry.skippedParts }),
    ...(entered === undefined ? {} : { assignees: entered }),
    ...(routed?.queue === undefined ? {} : { queue: routed.queue }),
  }
  const definitionStep = context.definition.steps.find((candidate) => candidate.key === step)
  // The next step's people are told that the task is theirs (SE-2, I2): one
  // task-assigned email per resolved member rides in the same operation, and
  // an unroutable step carries the owner alert instead (I10). An outcome that
  // ends the instance with a result tells the starter (ADR 0018), and so does
  // the completion of the last step.
  const outbox = [
    ...(next === undefined
      ? endMails(
          instance.starter,
          entry.result,
          step,
          outcome,
          actor,
          // The comment that ended the instance is for every reader; the others follow the step (VT-3).
          entry.result === undefined && definitionStep?.commentReaders === 'deciders'
            ? undefined
            : extra.comment,
          extra.standsFor,
          last?.part
        )
      : []),
    ...(next === undefined || entered === undefined
      ? []
      : taskEmails(next, entered, context.owner ?? actor, {
          away: context.away ?? [],
          flow: context.flow,
          ...(instance.starter === undefined ? {} : { starter: instance.starter }),
        })),
    ...(routed?.alert === undefined ? [] : [routed.alert]),
    ...(definitionStep === undefined
      ? []
      : callEntries(definitionStep, {
          instanceId: instance.instanceId,
          values: merged,
          user: actor,
          outcome,
          form: context.flow,
          log: context.log,
        })),
  ]
  const operation =
    outbox.length === 0
      ? createOperation(STEP_COMPLETED, change, deps, actor)
      : createOutboxOperation(STEP_COMPLETED, change, outbox, deps, actor)
  return { instance: completed, operation }
}

/**
 * The messages of a step that an instance enters (SE-2, AS-8): each person, the
 * stand-in of each one who is away, and the owner when no stand-in may act.
 */
export function taskEmails(
  step: FlowStep,
  assignees: readonly Assignee[],
  owner: ActorId,
  on: AwayOn
): readonly OutboxEntry[] {
  const everyone = groupCompletionOf(step) !== undefined
  const alert = stuckAlert(step, assignees, owner, on)
  return [
    ...withStandIns(assignmentEmails(assignees), assignees, everyone, on),
    ...(alert === undefined ? [] : [alert]),
  ]
}

/** What the completed steps captured so far, with what one more captured (FM-7). */
export function withCaptured(
  instance: Instance,
  captured: Readonly<Record<string, JsonValue>> | undefined
): Pick<Instance, 'captured'> {
  if (captured === undefined || Object.keys(captured).length === 0) return {}
  return { captured: { ...instance.captured, ...captured } }
}

/**
 * The message to the starter: how the instance ended, who ended it and why
 * (SE-2). A starter who completes the last step alone already knows it.
 */
function endMails(
  to: ActorId | undefined,
  result: string | undefined,
  step: string,
  outcome: string,
  actor: ActorId,
  comment: JsonValue | undefined,
  standsFor: JsonValue | undefined,
  part?: string
): readonly OutboxEntry[] {
  if (to === undefined || (result === undefined && to === actor)) return []
  const said = {
    ...(comment === undefined ? {} : { comment }),
    ...(standsFor === undefined ? {} : { actorFor: standsFor }),
  }
  const payload = {
    to,
    step,
    ...(part === undefined ? {} : { parts: [part] }),
    outcome,
    ...(result === undefined ? {} : { result }),
    actor,
    ...said,
  }
  const operation = result === undefined ? COMPLETED_NOTIFICATION : ENDED_NOTIFICATION
  return [{ operation, target: EMAIL_CONNECTOR, payload }]
}

/** Why a claim or a completion of a draft is refused (ADR 0014): the starter submits it first. */
export const DRAFT_REFUSAL = 'the instance is a draft; the starter submits it first'

/**
 * The outcome of a step's validation (FM-2, FM-3, FM-4): the captured keys
 * that survive (a skipped field drops out), or the reason the engine refuses
 * the values, with every validation error by field path when the refusal is
 * one (FM-4).
 */
export type ValidatedStep = {
  readonly captured: readonly string[]
  /** The marks of the signature fields (FM-8), which are no part of the captured values. */
  readonly marks?: Readonly<Record<string, JsonValue>>
  readonly reason?: string
  readonly errors?: readonly FieldError[]
}

/**
 * Validate the values that a step captures (FM-2, FM-3, FM-4, A9). The engine
 * does not trust the client: it runs the step's rules again over the state
 * the submission creates, so a rule keyed on a value the user just typed
 * reads it exactly as the next read will. A skipped field drops out of the
 * capture before any check (FM-2). A captured key outside `editable` is
 * refused by name (FM-3). Every remaining captured value is validated against
 * its control, and a required field the step will hold empty is an error,
 * each one named by field path (FM-4). A completion and a submit (ADR 0014)
 * share this rule, so the request form and a later step validate alike.
 * `refuses` leaves the empty required fields out: a person who rejects gives a
 * reason, not the answers that an approval needs (ADR 0018). The rules see
 * `actor`; `signer` is who signs, which is another person when somebody stands
 * in for the actor (AS-8, FM-8).
 */
export function validateStep(
  step: FlowStep,
  actor: ActorId,
  instance: Instance,
  values: Readonly<Record<string, JsonValue>>,
  editable: readonly string[],
  refuses = false,
  signer: ActorId = actor
): ValidatedStep {
  const { plain, marks } = splitMarks(step, values)
  const merged = { ...instance.values, ...plain }
  let state: StepRuleState
  try {
    state = evaluateRules(step, merged, actor)
  } catch (error) {
    // A rule that gives no answer refuses the values and names itself (#296).
    if (error instanceof RuleFailed) return { captured: [], reason: error.message }
    throw error
  }
  const kept = Object.keys(values).filter((key) => state.fields[key]?.skipped !== true)
  const captured = kept.filter((key) => !Object.hasOwn(marks, key))
  const notEditable = kept.find((key) => !editable.includes(key))
  if (notEditable !== undefined) {
    return { captured, reason: `${notEditable} is not editable on this step (FM-3)` }
  }
  const errors = checkStep(
    step,
    kept,
    values,
    { ...instance, values: merged },
    state,
    signer,
    refuses,
    new Set(editable)
  )
  if (errors.length > 0) {
    const named = errors.map((error) => `${error.path} ${error.message}`).join('; ')
    return { captured, errors, reason: named }
  }
  return {
    captured,
    marks: capture(
      marks,
      kept.filter((key) => Object.hasOwn(marks, key))
    ),
  }
}

/** The version of the log that an instance view reflects (I5). An absent version is the empty log. */
function currentVersion(instance: Instance): Version {
  return instance.version ?? 0
}

/** Whether the acting principal is an assignee of the instance's current step (AC-4, AS-2). */
function isAssignee(instance: Instance, actor: ActorId): boolean {
  const step = instance.currentStep
  return instance.assignees.some(
    (assignee) => assignee.step === step && assignee.members.includes(actor)
  )
}

/** Why the engine refused a claim (AS-2, I5): a held task names the holder, an unheld one asks for a re-read. */
function claimRefusal(step: string, holder: ActorId | undefined): string {
  return holder === undefined
    ? `step ${step}: the view is stale, refresh and retry`
    : `step ${step}: claimed by ${holder} just now`
}

/**
 * The step that follows one key in definition order (WF-1); absent at the last
 * step. The completion advances to it, and the instance projection (#76) reads
 * the same transition, so the write path and the read cannot disagree.
 */
export function nextStep(definition: FlowDefinition, key: string): FlowStep | undefined {
  const index = definition.steps.findIndex((step) => step.key === key)
  return index === -1 ? undefined : definition.steps[index + 1]
}

/** The resource of one step (MVP.md 5.6): `flow:<slug>/step:<key>`. */
export function stepResource(flow: string, key: string): string {
  return `flow:${flow}/step:${key}`
}

/**
 * Validate the captured values and the required fields of a step (FM-1, FM-2,
 * FM-4). A skipped field already dropped out of `captured`, so it is neither
 * validated nor required; a hidden field is neither validated nor required
 * either, because nobody can fill a field they cannot see. Every other
 * captured value that is not blank is checked against its control through
 * `validateField`, and a required field that the step would leave without an
 * answer is an error. A required signature stands only while it is valid and
 * the actor's own (FM-8). The fields are read in definition order, so the
 * errors come out in one deterministic order (I6).
 */
function checkStep(
  step: FlowStep,
  captured: readonly string[],
  values: Readonly<Record<string, JsonValue>>,
  merged: Instance,
  state: StepRuleState,
  actor: ActorId,
  refuses: boolean,
  editable: ReadonlySet<string>
): readonly FieldError[] {
  const errors: FieldError[] = []
  const isCaptured = new Set(captured)
  for (const field of fieldsOf(step)) {
    const fieldState = state.fields[field.key]
    if (fieldState === undefined || fieldState.skipped) continue
    // A blank is no answer (FM-4): an optional field may hold one, which also
    // clears an earlier answer, and a required one says below that it is required.
    const blank = isEmpty(values[field.key]) && !UNANSWERED.has(field.control)
    if (fieldState.visible && isCaptured.has(field.key) && !blank) {
      const error = validateField(field, values[field.key])
      if (error !== undefined) errors.push(error)
    }
    if (field.control === 'signature') {
      const missing =
        !refuses && fieldState.required && !isCaptured.has(field.key)
          ? missingSignature(merged, step.key, field.key, actor)
          : undefined
      if (missing !== undefined) errors.push({ path: field.key, message: missing })
      continue
    }
    if (refuses || !fieldState.required || errors.some(({ path }) => path === field.key)) continue
    const value = merged.values?.[field.key]
    if (lacksAnswer(field.control, value, editable.has(field.key) && !fieldState.locked)) {
      const message = value === false ? 'must be ticked' : 'is required'
      errors.push({ path: field.key, message })
    }
  }
  return errors
}

/** The controls that a person does not answer with a value: a blank is refused like any other. */
const UNANSWERED: ReadonlySet<string> = new Set(['signature', 'static'])

/** Whether a value is a blank (FM-4): absent, null or an empty string. A required question asks for more: `lacksAnswer`. */
function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === ''
}

/** The capture after the skipped fields dropped out (FM-2, FM-4). */
function capture(
  values: Readonly<Record<string, JsonValue>>,
  keys: readonly string[]
): Record<string, JsonValue> {
  const kept: Record<string, JsonValue> = {}
  for (const key of keys) kept[key] = values[key]
  return kept
}
