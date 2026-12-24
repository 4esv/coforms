// S18, WF-2, ADR 0018: one instance whose outcomes lead elsewhere, for the
// invariant suites that a transition touches.

import { claim, complete } from '../engine/action.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import { parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import type { Operation } from '../engine/operation.js'
import type { TargetResolver } from '../engine/routing.js'
import { startInstance, submitInstance } from '../engine/submission.js'
import { deps, instanceIn, OWNER, STARTER } from './group-step.js'

const resolve: TargetResolver = (target) => ('starter' in target ? [STARTER] : [OWNER])

export const definition = parse(
  JSON.stringify({
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }] },
      {
        key: 'lead',
        targets: [{ user: OWNER }],
        outcomes: ['approve', 'reject', 'escalate', 'revise'],
        transitions: {
          reject: { end: 'rejected', comment: 'required' },
          escalate: { to: 'director' },
          revise: { to: 'request' },
        },
      },
      { key: 'finance', targets: [{ user: OWNER }], outcomes: ['approve'] },
      { key: 'director', targets: [{ user: OWNER }], outcomes: ['approve'] },
    ],
  })
)

const context = { flow: 'flow', definition, resolve, owner: OWNER }

function add(state: State, result: { operation?: Operation; reason?: string }): State {
  if (result.operation === undefined) throw new Error(result.reason)
  return apply(result.operation, state)
}

/** The state after the submit, the claim of the step `lead` and one outcome of it. */
export function after(outcome: string): State {
  const pushed = push(createFlow('flow'), definition, deps('push'), OWNER)
  const released = publish(pushed.flow, deps('publish'), OWNER)
  const flow = { slug: 'flow', versions: released.flow.versions }
  const started = startInstance(flow, 'inst-1', {}, STARTER, deps('start'), resolve)
  let state = [pushed, released, started].reduce(add, emptyState)
  state = add(state, submitInstance(started.instance, STARTER, {}, 0, context, deps('submit')))
  state = add(state, claim(instanceIn(state), OWNER, 1, deps('claim')))
  const chosen = complete(instanceIn(state), OWNER, outcome, {}, 2, context, deps(outcome), 'why')
  return add(state, chosen)
}
