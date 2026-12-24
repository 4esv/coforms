import { expect, test } from 'vitest'
import { apply, emptyState, type State } from '../engine/apply.js'
import type { Grant } from '../engine/authorize.js'
import { parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { instanceOf } from '../engine/instances.js'
import { createOperation, type OperationDeps } from '../engine/operation.js'
import { startInstance } from '../engine/submission.js'
import { resolveClientOperation, resolverFor } from '../server/intents.js'

// AS-1, FM-3, FM-7: a `field:` target reads the values the operation records,
// so a target never comes from a value the record leaves out, and a person a
// completion names receives the next step.

const SAM = 'user:sam'
const LEE = 'user:lee'
const ANA = 'user:ana'

const definition = parse(`{
  "schemaVersion": 2,
  "steps": [
    {
      "key": "request",
      "targets": [{ "starter": "starter" }],
      "fields": [{ "key": "summary", "control": "text" }]
    },
    { "key": "review", "targets": [{ "field": "reviewer" }], "outcomes": ["approve"] },
    {
      "key": "final",
      "targets": [{ "user": "user:ana" }],
      "fields": [{ "key": "reviewer", "control": "user" }],
      "outcomes": ["approve"]
    }
  ]
}
`)

const second = parse(`{
  "schemaVersion": 2,
  "steps": [
    {
      "key": "request",
      "targets": [{ "starter": "starter" }],
      "fields": [{ "key": "summary", "control": "text" }]
    },
    {
      "key": "review",
      "targets": [{ "user": "user:lee" }],
      "fields": [{ "key": "second", "control": "user" }],
      "editable": ["second"],
      "outcomes": ["approve"]
    },
    { "key": "final", "targets": [{ "field": "second" }], "outcomes": ["approve"] }
  ]
}
`)

function deps(id: string): OperationDeps {
  return { clock: () => 1, ids: () => id }
}

function submitted(flow: typeof definition, values: Record<string, string>): State {
  const pushed = push(createFlow('f'), flow, deps('push'), 'user:dana')
  const released = publish(pushed.flow, deps('publish'), 'user:dana')
  let state = apply(released.operation, apply(pushed.operation, emptyState))
  const grants: readonly Grant[] = [
    { principal: SAM, scopes: ['instance.start'], resource: 'flow:f' },
  ]
  const started = startInstance(
    released.flow,
    'inst-1',
    values,
    SAM,
    deps('start'),
    () => [],
    grants
  )
  state = apply(started.operation, state)
  return post(state, SAM, grants, {
    id: 'submit',
    type: 'instance.submitted@1',
    at: 2,
    payload: { instanceId: 'inst-1', version: 0, values: {} },
  })
}

function post(
  state: State,
  actor: string,
  grants: readonly Grant[],
  body: Record<string, unknown>
): State {
  const result = resolveClientOperation(
    {
      log: state.log,
      principal: { id: actor, groups: [] },
      grants,
      resolver: (starter: string | undefined, data: Record<string, unknown>) =>
        resolverFor(starter, data, new Map(), new Map()),
      now: () => 2,
    } as never,
    body
  )
  if ('error' in result) throw new Error(result.error)
  return apply(result.operation, state)
}

function members(state: State, step: string): readonly string[] {
  const held = instanceOf(state.log, 'inst-1')?.assignees ?? []
  return held.filter((assignee) => assignee.step === step).flatMap((assignee) => assignee.members)
}

test('AS-1 FM-3 a later step field carried by the draft picks no assignee', () => {
  expect(members(submitted(definition, { reviewer: LEE }), 'review')).toEqual([])
})

test('AS-1 FM-7 the person a completion names receives the next step', () => {
  const grants: readonly Grant[] = [
    { principal: LEE, scopes: ['step.outcome:approve'], resource: 'flow:f/step:review' },
  ]
  const claimed = post(submitted(second, {}), LEE, grants, {
    id: 'claim',
    type: 'step.claimed@1',
    at: 2,
    payload: { instanceId: 'inst-1', expectedVersion: 1 },
  })
  const state = post(claimed, LEE, grants, {
    id: 'complete',
    type: 'step.completed@1',
    at: 3,
    payload: { instanceId: 'inst-1', outcome: 'approve', version: 2, values: { second: ANA } },
  })
  expect(members(state, 'final')).toEqual([ANA])
})

const prefilled = parse(`{
  "schemaVersion": 2,
  "steps": [
    {
      "key": "request",
      "targets": [{ "starter": "starter" }],
      "fields": [
        { "key": "summary", "control": "text" },
        { "key": "department", "control": "text" }
      ],
      "editable": ["summary"]
    },
    { "key": "review", "targets": [{ "user": "user:lee" }], "outcomes": ["approve"] }
  ]
}
`)

test('FM-3 FM-6 a read-only request field keeps what the server set, never what a client sent', () => {
  // What the server supplied at the start is on the draft and stays.
  const pushed = push(createFlow('f'), prefilled, deps('push'), 'user:dana')
  const released = publish(pushed.flow, deps('publish'), 'user:dana')
  const published = apply(released.operation, apply(pushed.operation, emptyState))
  const grants: readonly Grant[] = [
    { principal: SAM, scopes: ['instance.start'], resource: 'flow:f' },
  ]
  const supplied = startInstance(
    released.flow,
    'inst-1',
    { department: 'Physics' },
    SAM,
    deps('start'),
    () => [],
    grants
  )
  const state = post(apply(supplied.operation, published), SAM, grants, {
    id: 'submit',
    type: 'instance.submitted@1',
    at: 2,
    payload: { instanceId: 'inst-1', version: 0, values: {} },
  })
  expect(instanceOf(state.log, 'inst-1')?.values).toEqual({ department: 'Physics' })

  // A client's start and draft edit cannot write it.
  const started = post(published, SAM, grants, {
    id: 'start-2',
    type: 'instance.started@1',
    at: 2,
    payload: { flow: 'f', instanceId: 'inst-2', values: { summary: 'a', department: 'Mine' } },
  })
  expect(instanceOf(started.log, 'inst-2')?.values).toEqual({ summary: 'a' })
  const edited = post(started, SAM, grants, {
    id: 'edit-2',
    type: 'draft.edited@1',
    at: 3,
    payload: { instanceId: 'inst-2', values: { summary: 'b', department: 'Mine' } },
  })
  expect(instanceOf(edited.log, 'inst-2')?.values).toEqual({ summary: 'b' })
})

test('FM-7 FM-3 what a later step captured survives a send back, and what only the draft says does not', () => {
  const grants: readonly Grant[] = [
    { principal: LEE, scopes: ['step.claim', 'step.outcome:approve'], resource: 'flow:f' },
    {
      principal: ANA,
      scopes: ['step.claim', 'step.outcome:approve', 'step.outcome:send_back'],
      resource: 'flow:f',
    },
  ]
  const step = (key: string, more: object) => ({ key, outcomes: ['approve'], ...more })
  const flow = parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [{ key: 'summary', control: 'text' }],
        },
        step('review', {
          targets: [{ user: LEE }],
          fields: [
            { key: 'controls', control: 'text', required: true },
            { key: 'note', control: 'text' },
          ],
          editable: ['controls', 'note'],
        }),
        step('final', { targets: [{ user: ANA }], outcomes: ['approve', 'send_back'] }),
      ],
    })
  )
  let state = submitted(flow, { summary: 'One' })
  let n = 0
  const act = (actor: string, type: string, payload: Record<string, unknown>) => {
    n += 1
    const version = instanceOf(state.log, 'inst-1')?.version ?? 0
    const read = type === 'step.claimed@1' ? { expectedVersion: version } : { version }
    const body = {
      id: `op-${n}`,
      type,
      at: 3 + n,
      payload: { instanceId: 'inst-1', ...read, ...payload },
    }
    state = post(state, actor, grants, body)
  }
  act(LEE, 'step.claimed@1', {})
  act(LEE, 'step.completed@1', {
    outcome: 'approve',
    values: { controls: 'Two stewards' },
  })
  act(ANA, 'step.claimed@1', {})
  act(ANA, 'step.sent-back@1', { to: 'request', comment: 'Which hall?' })
  // An older log may hold a draft edit that writes a field of a later step.
  state = apply(
    createOperation(
      'draft.edited@1',
      { instanceId: 'inst-1', values: { controls: 'None', note: 'Mine' } },
      deps('forged'),
      SAM
    ),
    state
  )
  act(SAM, 'instance.submitted@1', { values: { summary: 'Two' } })
  const again = instanceOf(state.log, 'inst-1')
  expect(again?.values).toEqual({ summary: 'Two', controls: 'Two stewards' })
  // The step starts with its earlier answer, so the required field is filled.
  act(LEE, 'step.claimed@1', {})
  act(LEE, 'step.completed@1', { outcome: 'approve', values: {} })
  expect(instanceOf(state.log, 'inst-1')?.currentStep).toBe('final')
  expect(instanceOf(state.log, 'inst-1')?.values?.controls).toBe('Two stewards')
})
