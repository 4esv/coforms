// Issue #293, AS-7, ADR 0017: one instance that waits on a group step, for the
// invariant suites that a group step extends.

import type { CompletionContext } from '../engine/action.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import { decide } from '../engine/decide.js'
import { parse, type StepCompletion } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import type { ProjectedInstance } from '../engine/instances.js'
import { instanceOf } from '../engine/instances.js'
import type { ActorId, OperationDeps } from '../engine/operation.js'
import type { TargetResolver } from '../engine/routing.js'
import { startInstance, submitInstance } from '../engine/submission.js'

export const STARTER = 'user:sam'
export const OWNER = 'user:priya'

/** Fixed sources for one operation (I6). */
export function deps(id: string): OperationDeps {
  return { clock: () => 1, ids: () => id }
}

export function resolverOf(members: readonly ActorId[]): TargetResolver {
  return (target) => ('starter' in target ? [STARTER] : members)
}

export function definitionOf(completion: StepCompletion) {
  const steps = [
    { key: 'request', targets: [{ starter: 'starter' }] },
    { key: 'committee', targets: [{ team: 'committee' }], outcomes: ['approve'], completion },
  ]
  return parse(JSON.stringify({ schemaVersion: 2, steps }))
}

/** The state after a submit that routes to a group step whose team has these members. */
export function submitted(completion: StepCompletion, members: readonly ActorId[]): State {
  const definition = definitionOf(completion)
  const pushed = push(createFlow('flow'), definition, deps('push'), OWNER)
  const released = publish(pushed.flow, deps('publish'), OWNER)
  const resolve = resolverOf(members)
  const flow = { slug: 'flow', versions: released.flow.versions }
  const started = startInstance(flow, 'inst-1', {}, STARTER, deps('start'), resolve)
  const context = { flow: 'flow', definition, resolve, owner: OWNER }
  const sent = submitInstance(started.instance, STARTER, {}, 0, context, deps('submit'))
  if (sent.operation === undefined) throw new Error(sent.reason)
  const operations = [pushed.operation, released.operation, started.operation, sent.operation]
  return operations.reduce((state, operation) => apply(operation, state), emptyState)
}

export function instanceIn(state: State): ProjectedInstance {
  const instance = instanceOf(state.log, 'inst-1')
  if (instance === undefined) throw new Error('the log holds no instance')
  return instance
}

/** Record one approval that its author based on `version`; throws when the engine refuses it. */
export function approve(
  state: State,
  completion: StepCompletion,
  person: ActorId,
  version: number
): State {
  const context: CompletionContext = { flow: 'flow', definition: definitionOf(completion) }
  const at = deps(`decision-${person}`)
  const result = decide(instanceIn(state), person, 'approve', undefined, version, context, at)
  if (result.operation === undefined) throw new Error(result.reason)
  return apply(result.operation, state)
}
