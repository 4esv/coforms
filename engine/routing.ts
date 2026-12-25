// Issue #16, I10, AS-1, AS-4, AS-5, A4, A8: target resolution and Unroutable routing.
//
// I10: if the targets of a task resolve to nobody, the task goes to the
// Unroutable queue and the flow owner gets an alert. The engine never drops a
// task silently. AS-4: groups and teams resolve live, and dynamic targets
// resolve once; the instance records both. Routing is a pure function of the
// step, the resolver and the flow owner: it reads no clock, no random source
// and no directory of its own (I6), so the same inputs give the same route.

import type { FlowStep, Target } from './definition.js'
import { currentRound, isShort, openRound, shortParts } from './group.js'
import type { Assignee, Instance } from './instance.js'
import type { ActorId } from './operation.js'
import type { OutboxEntry } from './outbox.js'
import { partsOf, type SkippedPart } from './parts.js'

/**
 * Resolve one target to the principal IDs that it names (I10, AS-4). The
 * caller injects it: a group or a team resolves live through the directory,
 * and a dynamic target resolves once. It returns an empty list when the target
 * resolves to nobody.
 */
export type TargetResolver = (target: Target) => readonly string[]

/**
 * The queue that holds a task whose targets resolve to nobody (I10, AS-5). It
 * is a marker, not a principal: it names the destination, so that the task is
 * never dropped.
 */
export const UNROUTABLE_QUEUE = 'queue:unroutable'

/**
 * The queue that the open step belongs in, from the people that it has (I10,
 * AS-5): the undo of a withdrawal opens a step again, and nobody more can act
 * on it than before. A step that recorded no assignees says nothing.
 */
export function queueOf(instance: Instance): string | undefined {
  if (instance.submitted === false || instance.holder !== undefined) return undefined
  const round = currentRound(instance)
  const own = instance.assignees.filter(({ step }) => step === instance.currentStep)
  const stuck =
    round === undefined
      ? own.length > 0 && own.every(({ members }) => members.length === 0)
      : isShort(round)
  return stuck ? UNROUTABLE_QUEUE : undefined
}

/**
 * The connector operation that alerts the flow owner about an unroutable task
 * (I10, SE-2). It is the `unroutable` event type of SE-2.
 */
export const UNROUTABLE_ALERT = 'send-unroutable'

/** The connector that carries an alert (SE-1, SE-2). */
export const ALERT_CONNECTOR = 'connector-smtp'

/**
 * The route of one step's task (I10, AS-4). It carries the resolved assignees
 * with their membership snapshots, or, when the targets resolve to nobody, the
 * Unroutable queue and the alert that the flow owner receives.
 */
export type RouteResult = {
  /** The step whose task this is (WF-1). */
  readonly step: string
  /** The resolved assignees with their membership snapshots (I13). It is empty when the task is unroutable (I10). */
  readonly assignees: readonly Assignee[]
  /** The parts that do not apply, with the condition of each (WF-6); absent when all of them do. */
  readonly skippedParts?: readonly SkippedPart[]
  /** The Unroutable queue when no target resolved (I10, AS-5); absent otherwise. */
  readonly queue?: string
  /** The alert to the flow owner when the task is unroutable (I10, SE-2); absent otherwise. */
  readonly alert?: OutboxEntry
}

/**
 * Resolve the targets of a step to assignees (AS-4, I13). Every target yields
 * one assignee with the members that the resolver returns, so a target that
 * resolves to nobody carries an empty membership snapshot (I13, I10). The
 * resolution is deterministic (I6): it depends on the step and the resolver
 * alone. On a step with parts each part that applies has its own (WF-6).
 */
export function resolveAssignees(
  step: FlowStep,
  resolve: TargetResolver,
  skipped: readonly SkippedPart[] = []
): readonly Assignee[] {
  if (step.parts === undefined) {
    return step.targets.map((target) => ({ step: step.key, target, members: resolve(target) }))
  }
  return partsOf(step)
    .filter((part) => !skipped.some((one) => one.part === part.key))
    .flatMap((part) =>
      part.targets.map((target) => ({
        step: step.key,
        part: part.key,
        target,
        members: resolve(target),
      }))
    )
}

/**
 * Route the task of a step (I10, AS-4). When at least one target resolves to a
 * member the task routes to those assignees and raises no alert. When every
 * target resolves to nobody the task goes to the Unroutable queue and the flow
 * owner gets an alert, so the task is never dropped. `skipped` are the parts
 * that do not apply (WF-6). The function is pure and deterministic (I6).
 */
export function route(
  step: FlowStep,
  resolve: TargetResolver,
  owner: ActorId,
  skipped: readonly SkippedPart[] = []
): RouteResult {
  const assignees = resolveAssignees(step, resolve, skipped)
  const out = skipped.length === 0 ? {} : { skippedParts: skipped }
  // A group step with fewer people than its policy needs cannot complete, so
  // it is unroutable too (AS-7, ADR 0017). One such part is enough: the people
  // of the others can still decide (WF-6).
  const round = openRound(step, assignees, 0, skipped)
  const routed =
    round === undefined
      ? assignees.some((assignee) => assignee.members.length > 0)
      : !isShort(round)
  if (routed) return { step: step.key, assignees, ...out }
  const alert = alertOwner(step.key, owner, round === undefined ? [] : shortParts(round))
  return { step: step.key, assignees, ...out, queue: UNROUTABLE_QUEUE, alert }
}

/** The alert that the flow owner receives for an unroutable task (I10, SE-2), with the parts it is about (WF-6). */
export function alertOwner(
  step: string,
  owner: ActorId,
  parts: readonly string[] = []
): OutboxEntry {
  return {
    operation: UNROUTABLE_ALERT,
    target: ALERT_CONNECTOR,
    payload: { to: owner, step, ...(parts.length === 0 ? {} : { parts }) },
  }
}
