// Issue #293, AS-7, ADR 0017: one instance that waits on a group step, for the
// invariant suites that a group step extends. Issue #317, WF-6, ADR 0037: the
// same for a step whose parts decide side by side.

import type { CompletionContext } from '../engine/action.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import { decide } from '../engine/decide.js'
import { type JsonValue, parse, type StepCompletion } from '../engine/definition.js'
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

/** The people of a group step, or of each part of a step by the key of the part. */
export type Members = readonly ActorId[] | Readonly<Record<string, readonly ActorId[]>>

const isParts = (members: Members): members is Readonly<Record<string, readonly ActorId[]>> =>
  !Array.isArray(members)

export function resolverOf(members: Members): TargetResolver {
  return (target) => {
    if ('starter' in target) return [STARTER]
    if (!isParts(members)) return members
    return 'team' in target ? (members[target.team] ?? []) : []
  }
}

/** Parts that each ask the team of their name; one entry can add a policy or a condition. */
export type PartsRule = Readonly<
  Record<string, { readonly completion?: StepCompletion; readonly skipWhen?: JsonValue }>
>

/** How the step under test decides: a policy for one group, or parts side by side. */
export type Rule = StepCompletion | { readonly parts: PartsRule }

export function definitionOf(rule: Rule) {
  const decides =
    typeof rule === 'object' && 'parts' in rule
      ? {
          parts: Object.entries(rule.parts).map(([key, settings]) => ({
            key,
            targets: [{ team: key }],
            ...settings,
          })),
        }
      : { targets: [{ team: 'committee' }], completion: rule }
  const steps = [
    { key: 'request', targets: [{ starter: 'starter' }] },
    { key: 'committee', outcomes: ['approve'], ...decides },
  ]
  return parse(JSON.stringify({ schemaVersion: 2, steps }))
}

/** The state after a submit that routes to a group step whose team has these members. */
export function submitted(rule: Rule, members: Members): State {
  const definition = definitionOf(rule)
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
  rule: Rule,
  person: ActorId,
  version: number,
  part?: string
): State {
  const context: CompletionContext = { flow: 'flow', definition: definitionOf(rule) }
  const at = deps(`decision-${person}-${part ?? ''}`)
  const result = decide(instanceIn(state), person, 'approve', undefined, version, context, at, part)
  if (result.operation === undefined) throw new Error(result.reason)
  return apply(result.operation, state)
}
