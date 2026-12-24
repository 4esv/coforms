import { expect, test } from 'vitest'
import { claim } from '../engine/action.js'
import { apply, emptyState, type State } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import { parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { instanceOf } from '../engine/instances.js'
import type { OperationDeps } from '../engine/operation.js'
import type { TargetResolver } from '../engine/routing.js'
import { startInstance, submitInstance } from '../engine/submission.js'

// AS-2, AS-3, I5: the first person to claim a task owns it. Another person
// moves it only through a takeover, a release or a reassignment, each with its
// own rules, so a claim of a held task is refused even on the current version.

const SLUG = 'course-overload'
const SAM = 'user:sam'
const LEE = 'user:lee'
const ANA = 'user:ana'
const OKAFOR = 'user:okafor'

const definition = parse(`{
  "schemaVersion": 2,
  "steps": [
    {
      "key": "request",
      "targets": [{ "starter": "starter" }],
      "fields": [{ "key": "advisor", "control": "user" }],
      "editable": ["advisor"]
    },
    { "key": "registrar", "targets": [{ "team": "registrar-office" }], "outcomes": ["approve"] },
    { "key": "advisor", "targets": [{ "field": "advisor" }], "outcomes": ["approve"] }
  ]
}
`)

const grants: readonly Grant[] = [
  { principal: SAM, scopes: ['instance.start'], resource: `flow:${SLUG}` },
]

/** The directory with the registrars it holds now (AS-4). */
function directory(registrars: readonly string[]): TargetResolver {
  return (target) => {
    if ('starter' in target) return [SAM]
    if ('team' in target) return registrars
    if ('field' in target) return [OKAFOR]
    return []
  }
}

function deps(id: string, at: number): OperationDeps {
  return { clock: () => at, ids: () => id }
}

/** The log with the registrar task open, routed when the team held Lee alone. */
function routedState(): State {
  const pushed = push(createFlow(SLUG), definition, deps('push', 1), 'user:dana')
  const released = publish(pushed.flow, deps('publish', 2), 'user:dana')
  let state = apply(released.operation, apply(pushed.operation, emptyState))
  const resolve = directory([LEE])
  const started = startInstance(
    { slug: SLUG, versions: released.flow.versions },
    'inst-1',
    { advisor: OKAFOR },
    SAM,
    deps('op-1', 3),
    resolve,
    grants
  )
  state = apply(started.operation, state)
  const submitted = submitInstance(
    started.instance,
    SAM,
    {},
    0,
    { flow: SLUG, definition, resolve, grants },
    deps('op-2', 4)
  )
  if (submitted.operation === undefined) throw new Error(submitted.reason)
  return apply(submitted.operation, state)
}

test('AS-2 AS-3 a claim of a held task is refused, on the current version too', () => {
  const state = routedState()
  const open = instanceOf(state.log, 'inst-1')
  if (open === undefined) throw new Error('not projected')
  const first = claim(open, LEE, open.version ?? 0, deps('op-3', 5))
  if (first.operation === undefined) throw new Error(first.reason)
  const held = instanceOf(apply(first.operation, state).log, 'inst-1')
  if (held === undefined) throw new Error('not projected')

  const second = claim(held, ANA, held.version ?? 0, deps('op-4', 6), directory([LEE, ANA]))
  expect(second.accepted).toBe(false)
  expect(second.operation).toBeUndefined()
  expect(second.reason).toContain(LEE)
  expect(second.instance.holder).toBe(LEE)

  // A second claim by the holder would restart the idle period that a
  // takeover measures (AS-3), so it is refused too.
  const again = claim(held, LEE, held.version ?? 0, deps('op-4', 6))
  expect(again.accepted).toBe(false)
})
