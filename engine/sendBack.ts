// Issue #48, S11, WF-2, WF-3, AC-4, SE-2, I2, I5, I6, I8, I14: send an
// instance back for revision.
// Issue #76, DX-1, #187: a send back names the instance it acts on.
//
// S11: Jordan, a registrar reviewer, holds only `step.outcome:send_back` on
// the registrar step, so he may send a task back and may not approve it
// (AC-4). A send back is the outcome `send_back` whose transition moves the
// instance BACK to a named step instead of forward (WF-2). It requires a
// comment (WF-3): the engine refuses a send back with no comment. The step
// that the instance revisits records the next revision, and the timeline keeps
// both revisions (WF-3). Only the holder may send the step back, and the
// engine refuses a view that is stale at once, so a holder with a stale view
// re-reads (I5). On acceptance the note to the people who must act on the
// target step rides in the same operation (I2, SE-2): one apply commits the
// state change and its side effect together. The function is pure and
// deterministic (I6): it reads no clock, no random source and no I/O of its
// own, and the injected operation sources come in as arguments.

import type { Absence } from './absence.js'
import { authorize, type Grant } from './authorize.js'
import type { Version } from './concurrency.js'
import type { FlowDefinition } from './definition.js'
import { closeRound, currentRound, decidersOf, enterRound, groupCompletionOf } from './group.js'
import { type Instance, recordAssignees } from './instance.js'
import type { ActorId, Operation, OperationDeps } from './operation.js'
import { createOutboxOperation, type OutboxEntry } from './outbox.js'
import { route, type TargetResolver } from './routing.js'
import { type NoSeat, outcomesOf, type Seat, seatOf } from './seat.js'
import { standingsOf, stuckAlert, withStandIns, withStoodIn } from './standing.js'
import { EMAIL_CONNECTOR, partsNamed } from './submission.js'
import { SEND_BACK_OUTCOME } from './transitions.js'
import { backRefusal, skippedPartsOf } from './workflow.js'

/** The versioned event type of a send back (S11, WF-3). */
export const STEP_SENT_BACK = 'step.sent-back@1'

export { SEND_BACK_OUTCOME }

/**
 * The connector operation that carries the note of a send back to the people
 * who must act on the target step (SE-2, the "sent back" template).
 */
export const SENT_BACK_NOTIFICATION = 'send-sent-back'

/**
 * The context that a send back needs (S11): the flow slug, so the engine can
 * build the resource of the current step and authorize `step.outcome:send_back`
 * on it (AC-4), and the scopes that apply to the acting principal; when they
 * are given the engine authorizes the outcome from them (I8). It mirrors
 * `CompletionContext` (action.ts).
 */
export type SendBackContext = {
  readonly flow: string
  /**
   * The definition that the instance runs on (DF-2), so the engine can find
   * the step it moves the instance back to and record that step's assignees
   * (AS-4, I13).
   */
  readonly definition: FlowDefinition
  readonly grants?: readonly Grant[]
  /**
   * The resolver that the step it moves back to resolves through (AS-1, AS-4,
   * I13). It mirrors `CompletionContext.resolve` (action.ts). An absent
   * resolver resolves nothing, so the operation records no assignees rather
   * than inventing a resolution.
   */
  readonly resolve?: TargetResolver
  /** The flow owner that an unroutable target step alerts (I10); absent is the actor. */
  readonly owner?: ActorId
  /** The absences that run now (AS-8). */
  readonly away?: readonly Absence[]
}

/**
 * Why a send back was refused (I5, WF-3, AC-4): no step to return, a stale
 * view, an empty comment, an actor that is not the holder, an actor that may
 * not choose the send back outcome, or a target step on which nobody could
 * decide (WF-6). The engine names the kind so a caller
 * maps the refusal without reading the message.
 */
export type SendBackRefusal = 'no-step' | 'stale' | 'comment' | 'holder' | 'outcome' | 'target'

/**
 * The result of a send back (I5, WF-3, AC-4, I14). `accepted` says whether the
 * engine moved the instance back. When it did not, the instance is unchanged,
 * `operation` and `outbox` are absent, and `reason` says why: no current step,
 * a stale view, an empty comment, an actor that is not the holder, or an actor
 * that may not choose the send back outcome.
 */
export type SendBackResult = {
  readonly accepted: boolean
  readonly instance: Instance
  /** The operation that records the accepted send back (I14); absent when the engine refused. */
  readonly operation?: Operation
  /** The note to the target step (I2, SE-2); absent when the engine refused. */
  readonly outbox?: OutboxEntry
  /** Why the engine refused the send back (I5, WF-3, AC-4); absent when it accepted. */
  readonly reason?: string
  /** The kind of refusal, so a caller maps it without reading `reason`; absent when accepted. */
  readonly refusal?: SendBackRefusal
}

/**
 * Send the current step of an instance back to a named step (S11, WF-3, AC-4,
 * I5, I2). The engine accepts the send back only when the acting principal is
 * the holder of the current step, the comment is present (WF-3), the view is
 * not stale (I5), and the principal holds `step.outcome:send_back` on the
 * current step (AC-4, I8). A stale view is refused at once, so the caller
 * re-reads and retries (I5), and an empty comment is refused, so every send
 * back carries the note that the person who corrects the request needs
 * (WF-3). On acceptance the engine moves `currentStep` back to `toStep`,
 * records the next revision of that step, clears the holder, and returns the
 * note to the target step, which the operation carries in the same commit
 * (I2, SE-2). When the caller gives a resolver, the engine also records the
 * target step's resolved assignees (AS-4, I13), exactly as a start records the
 * first step's. On a step with parts, `part` names the part that the actor
 * decides for (WF-6). The function is pure and deterministic (I6).
 */
export function sendBack(
  instance: Instance,
  actor: ActorId,
  toStep: string,
  comment: string,
  expectedVersion: Version,
  context: SendBackContext,
  deps: OperationDeps,
  part?: string
): SendBackResult {
  const step = instance.currentStep
  if (step === undefined) {
    return {
      accepted: false,
      instance,
      reason: 'the instance has no current step to send back',
      refusal: 'no-step',
    }
  }
  const version = currentVersion(instance)
  // On a group step any decider who has not decided may send it back, from any
  // view of the round (AS-7, ADR 0017).
  const round = currentRound(instance)
  if (round === undefined ? expectedVersion !== version : expectedVersion < round.since) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: the view is stale, refresh and retry`,
      refusal: 'stale',
    }
  }
  if (comment.trim().length === 0) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: a send back needs a comment (WF-3)`,
      refusal: 'comment',
    }
  }
  const standings = instance.holder === actor ? [] : standingsOf(instance, actor)
  const [held] = standings
  const seat: Seat | NoSeat =
    round === undefined
      ? held === undefined
        ? {}
        : { standsFor: held.person }
      : seatOf(round, actor, part, standings)
  if ('refusal' in seat) {
    return { accepted: false, instance, reason: `step ${step}: ${seat.refusal}`, refusal: 'holder' }
  }
  if (round === undefined && instance.holder !== (seat.standsFor ?? actor)) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: ${actor} does not hold the step`,
      refusal: 'holder',
    }
  }
  const resource = stepResource(context.flow, step)
  const mayChoose =
    outcomesOf(seat, standings)?.includes(SEND_BACK_OUTCOME) ??
    (context.grants === undefined || authorize(context.grants, 'step.outcome:send_back', resource))
  if (!mayChoose) {
    return {
      accepted: false,
      instance,
      reason: `step ${step}: ${seat.standsFor ?? actor} lacks step.outcome:send_back (AC-4)`,
      refusal: 'outcome',
    }
  }
  const stuck = backRefusal(context.definition, toStep, instance.values ?? {})
  if (stuck !== undefined) {
    return { accepted: false, instance, reason: stuck, refusal: 'target' }
  }
  const moved = moveBack(
    instance,
    step,
    actor,
    SEND_BACK_OUTCOME,
    toStep,
    comment,
    context,
    deps,
    seat
  )
  return { accepted: true, ...moved }
}

/**
 * Move an instance back from its current step to an earlier one (WF-3, I2, I4).
 * The caller has authorized the outcome and checked the comment. A send back
 * and an outcome that leads to an earlier step (ADR 0018) share this path; the
 * event names the outcome when it is not `send_back`, and the part that decided
 * on a step with parts (WF-6). The caller has asked `backRefusal`.
 */
export function moveBack(
  instance: Instance,
  step: string,
  actor: ActorId,
  outcome: string,
  toStep: string,
  comment: string,
  context: SendBackContext,
  deps: OperationDeps,
  /** The part that decided, and the person that the actor stood in for (WF-6, AS-8). */
  seat: Seat = {}
): {
  readonly instance: Instance
  readonly operation: Operation
  readonly outbox: OutboxEntry
} {
  const revision = revisionOf(instance, toStep) + 1
  const revisions = { ...(instance.revisions ?? {}), [toStep]: revision }
  // A send back to the request form makes the instance a draft again (ADR
  // 0014): the starter corrects and resubmits it through the submit path.
  const draftAgain = context.definition.steps[0]?.key === toStep
  // The engine records the target step's resolved assignees exactly as a start
  // records the first step's (AS-4, I13), or the Unroutable queue with the
  // owner alert (I10). A caller that gives no resolver records none, so the
  // engine never invents a resolution.
  const target = context.definition.steps.find((candidate) => candidate.key === toStep)
  const skipped = target === undefined ? [] : skippedPartsOf(target, instance.values ?? {})
  const routed =
    target === undefined || context.resolve === undefined
      ? undefined
      : route(target, context.resolve, context.owner ?? actor, skipped)
  const entered = routed?.assignees
  const at = deps.clock()
  const { standing: _, ...left } = instance
  const moved: Instance = {
    ...withStoodIn(
      closeRound(left, step, { actor, ...seat, outcome, comment, at }),
      actor,
      step,
      seat.standsFor
    ),
    currentStep: toStep,
    holder: undefined,
    queue: routed?.queue,
    revisions,
    version: currentVersion(instance) + 1,
    ...(draftAgain ? { submitted: false } : {}),
  }
  const sentBack =
    entered === undefined ? moved : enterRound(recordAssignees(moved, entered), target, skipped)
  const change = {
    instanceId: instance.instanceId,
    from: step,
    ...seat,
    to: toStep,
    ...(outcome === SEND_BACK_OUTCOME ? {} : { outcome }),
    comment,
    revision,
    ...(skipped.length === 0 ? {} : { skippedParts: skipped }),
    ...(entered === undefined ? {} : { assignees: entered }),
    ...(routed?.queue === undefined ? {} : { queue: routed.queue }),
  }
  const outbox = note(instance, actor, step, toStep, comment, seat.standsFor)
  // Every decider of a group step reads the note (AS-7, SE-2).
  const notes =
    groupCompletionOf(target) === undefined
      ? [outbox]
      : decidersOf(entered ?? [], toStep).map((to) => ({
          ...outbox,
          payload: { ...outbox.payload, to, ...partsNamed(to, entered ?? []) },
        }))
  // A draft is the starter's alone, so nobody stands in for it (ADR 0014).
  const on =
    draftAgain || target === undefined || entered === undefined
      ? undefined
      : {
          away: context.away ?? [],
          flow: context.flow,
          ...(instance.starter === undefined ? {} : { starter: instance.starter }),
        }
  const everyone = groupCompletionOf(target) !== undefined
  const stuck =
    target === undefined ? undefined : stuckAlert(target, entered ?? [], context.owner ?? actor, on)
  const entries = [
    ...withStandIns(notes, entered ?? [], everyone, on),
    ...(routed?.alert === undefined ? [] : [routed.alert]),
    ...(stuck === undefined ? [] : [stuck]),
  ]
  const operation = createOutboxOperation(STEP_SENT_BACK, change, entries, deps, actor)
  return { instance: sentBack, operation, outbox }
}

/** The version of the log that an instance view reflects (I5). An absent version is the empty log. */
function currentVersion(instance: Instance): Version {
  return instance.version ?? 0
}

/** The revision that the instance is on for one step (WF-3, S11): its first entry is revision 1. */
function revisionOf(instance: Instance, step: string): number {
  return instance.revisions?.[step] ?? 1
}

/** The resource of one step (MVP.md 5.6): `flow:<slug>/step:<key>`. */
function stepResource(flow: string, key: string): string {
  return `flow:${flow}/step:${key}`
}

/**
 * The note that a send back records to the people who must act on the target
 * step (I2, SE-2): the connector operation, the connector, the recipient, the
 * target step, the step it was sent from, the actor and the comment. The
 * comment is the note that the story shows above the form.
 */
function note(
  instance: Instance,
  actor: ActorId,
  from: string,
  toStep: string,
  comment: string,
  standsFor: ActorId | undefined
): OutboxEntry {
  const to = instance.assignees.find((assignee) => assignee.step === toStep)?.members[0]
  const person = standsFor === undefined ? {} : { actorFor: standsFor }
  const payload = { to, step: toStep, from, actor, ...person, comment }
  return { operation: SENT_BACK_NOTIFICATION, target: EMAIL_CONNECTOR, payload }
}
