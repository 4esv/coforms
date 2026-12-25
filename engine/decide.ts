// Issue #293, S17, AS-7, AC-4, WF-2, WF-5, ID-5, ADR 0017, I1, I5, I8, I10,
// I14: record a decision on a group step, and take a person out of one.
//
// An approval that does not meet the policy is a `step.decided@1`. The
// decision that closes the step, by meeting the policy or by not approving,
// is the `step.completed@1` that closes any step, so a round has exactly one
// closing event. A send back stays `step.sent-back@1` (sendBack.ts). Both
// functions are pure (I6).

import {
  type ActionResult,
  type CompletionContext,
  closeStep,
  commentRefusal,
  DRAFT_REFUSAL,
  stepResource,
} from './action.js'
import { authorize } from './authorize.js'
import type { Version } from './concurrency.js'
import {
  approvedParts,
  currentRound,
  type Decision,
  type GroupRound,
  isMet,
  isShort,
  shortParts,
  withDeciders,
  withDecision,
  withRound,
} from './group.js'
import type { Instance } from './instance.js'
import { type ActorId, createOperation, type Operation, type OperationDeps } from './operation.js'
import { createOutboxOperation } from './outbox.js'
import { alertOwner, UNROUTABLE_QUEUE } from './routing.js'
import { outcomesOf, seatOf } from './seat.js'
import { moveBack, SEND_BACK_OUTCOME } from './sendBack.js'
import { standingsOf, withStoodIn } from './standing.js'
import { destinationOf } from './transitions.js'
import { backRefusal, routeOrRefusal } from './workflow.js'

/** The versioned event type of a decision that leaves the step open (AS-7). */
export const STEP_DECIDED = 'step.decided@1'

/** The versioned event type of a decider who leaves the set (AS-7, ID-5). */
export const DECIDER_REMOVED = 'step.decider-removed@1'

/**
 * Record one decision on the current group step (AS-7, AC-4, I5). The actor
 * must be a decider who has not decided, and must hold the outcome's scope. Any
 * view of the current round is current: another decision does not make it
 * stale, because each person writes only their own. On a step with parts the
 * decision counts for one part, which `part` names when the actor belongs to
 * more than one (WF-6). An outcome that does not approve closes the step at
 * once, whatever the other parts have.
 */
export function decide(
  instance: Instance,
  actor: ActorId,
  outcome: string,
  comment: string | undefined,
  expectedVersion: Version,
  context: CompletionContext,
  deps: OperationDeps,
  part?: string
): ActionResult {
  const refuse = (reason: string): ActionResult => ({ accepted: false, instance, reason })
  const step = instance.currentStep
  if (step === undefined) return refuse('the instance has no current step to decide on')
  if (instance.submitted === false) return refuse(DRAFT_REFUSAL)
  const round = currentRound(instance)
  if (round === undefined) {
    return refuse(`step ${step}: one person completes this step; claim the task and complete it`)
  }
  if (expectedVersion < round.since) {
    return refuse(`step ${step}: the view is stale, refresh and retry`)
  }
  const standings = standingsOf(instance, actor)
  const seat = seatOf(round, actor, part, standings)
  if ('refusal' in seat) return refuse(`step ${step}: ${seat.refusal}`)
  if (outcome === SEND_BACK_OUTCOME) {
    return refuse(`step ${step}: a send back names the step it returns to (step.sent-back@1, WF-3)`)
  }
  const listed = context.definition.steps.find((candidate) => candidate.key === step)?.outcomes
  if (listed !== undefined && !listed.includes(outcome)) {
    return refuse(`step ${step}: ${outcome} is not an outcome of the step (WF-2)`)
  }
  const mayChoose =
    outcomesOf(seat, standings)?.includes(outcome) ??
    (context.grants === undefined ||
      authorize(context.grants, `step.outcome:${outcome}`, stepResource(context.flow, step)))
  if (!mayChoose) {
    return refuse(`step ${step}: ${seat.standsFor ?? actor} lacks step.outcome:${outcome} (AC-4)`)
  }
  const said = comment?.trim()
  const note: { comment?: string } = said === undefined || said === '' ? {} : { comment: said }
  const unexplained = commentRefusal(context.definition, step, outcome, said ?? '')
  if (unexplained !== undefined) return refuse(unexplained)
  const destination = destinationOf(context.definition, step, outcome)
  if (outcome !== round.approves && destination.kind === 'back') {
    const to = destination.step.key
    const stuck = backRefusal(context.definition, to, instance.values ?? {})
    if (stuck !== undefined) return refuse(stuck)
    const words = said ?? ''
    const moved = moveBack(instance, step, actor, outcome, to, words, context, deps, seat)
    return { accepted: true, ...moved }
  }
  const at = deps.clock()
  const decision: Decision = { actor, ...seat, outcome, ...note, at }
  const decided = withDecision(round, decision)
  if (outcome !== round.approves || isMet(decided)) {
    const routing = routeOrRefusal(context.definition, step, instance.values ?? {}, outcome)
    if ('refusal' in routing) return refuse(routing.refusal)
    const extra = { ...seat, ...note, decision: true }
    const closed = closeStep(instance, step, actor, outcome, {}, context, deps, extra, decision)
    return { accepted: true, ...closed }
  }
  const change = {
    instanceId: instance.instanceId,
    step,
    ...seat,
    outcome,
    ...note,
    ...newlyApproved(round, decided),
  }
  const { standing: _, ...left } = instance
  const next = withStoodIn(left, actor, step, seat.standsFor)
  return {
    accepted: true,
    instance: withRound({ ...next, version: (instance.version ?? 0) + 1 }, step, decided),
    operation: createOperation(STEP_DECIDED, change, deps, actor),
  }
}

/** The parts that a change of the round completed (WF-6), so that a report reads them without the round (VT-9). */
function newlyApproved(
  before: GroupRound,
  after: GroupRound
): { readonly approvedParts?: readonly string[] } {
  const had = approvedParts(before)
  const parts = approvedParts(after).filter((key) => !had.includes(key))
  return parts.length === 0 ? {} : { approvedParts: parts }
}

/** What the removal of a decider did: the operations, in order, and the instance after them. */
export type RemovalResult = {
  readonly instance: Instance
  readonly operations: readonly Operation[]
}

/**
 * Take a deprovisioned person out of the current group step (AS-7, ID-5, I10).
 * A decision they made stands. When the approvals that are left meet the
 * policy, a second operation completes the step with the approving outcome,
 * so nobody waits for a person who is gone. When too few people are left, the
 * task is Unroutable and the owner gets the alert. The person leaves every
 * part of the step that they belong to (WF-6). Undefined when the person is no
 * decider of the current step.
 */
export function removeDecider(
  instance: Instance,
  person: ActorId,
  reason: string,
  actor: ActorId,
  context: CompletionContext,
  deps: OperationDeps
): RemovalResult | undefined {
  const step = instance.currentStep
  const round = currentRound(instance)
  if (step === undefined || round === undefined || !round.deciders.includes(person)) {
    return undefined
  }
  const left = withDeciders(round, { remove: person })
  const short = isShort(left)
  const removed = withRound(
    {
      ...instance,
      version: (instance.version ?? 0) + 1,
      queue: short ? UNROUTABLE_QUEUE : undefined,
    },
    step,
    left
  )
  const change = {
    instanceId: instance.instanceId,
    step,
    decider: person,
    reason,
    ...newlyApproved(round, left),
    ...(short ? { queue: UNROUTABLE_QUEUE } : {}),
  }
  // One alert for each time the task becomes unroutable.
  const alerts =
    short && instance.queue === undefined
      ? [alertOwner(step, context.owner ?? actor, shortParts(left))]
      : []
  const operation =
    alerts.length === 0
      ? createOperation(DECIDER_REMOVED, change, deps, actor)
      : createOutboxOperation(DECIDER_REMOVED, change, alerts, deps, actor)
  if (!isMet(left)) return { instance: removed, operations: [operation] }
  // A skip condition that gives no answer keeps the step open; the next
  // decision names the rule (#296).
  const { definition } = context
  if ('refusal' in routeOrRefusal(definition, step, removed.values ?? {}, round.approves)) {
    return { instance: removed, operations: [operation] }
  }
  const closed = closeStep(removed, step, actor, round.approves, {}, context, deps, {
    decision: false,
  })
  return { instance: closed.instance, operations: [operation, closed.operation] }
}
