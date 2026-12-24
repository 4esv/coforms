// VT-1, VT-2, WF-1, S05, I8: the path of an open request, as its answers stand
// now. The route decides it (engine/workflow.ts), and a reader who may not see
// an answer learns nothing about it from the path.

import { expect, test } from 'vitest'
import { boardRow } from '../engine/board.js'
import type { FlowDefinition, JsonValue } from '../engine/definition.js'
import { type ProjectedInstance, readInstance } from '../engine/instances.js'
import type { Log } from '../engine/operation.js'
import { pathOf, trackerOf } from '../engine/tracker.js'
import { comingSkips, routeAfter } from '../engine/workflow.js'

const upTo = (key: string, limit: number): JsonValue => ({ '<=': [{ var: key }, limit] })
const total = { key: 'total', control: 'money', label: 'Total' } as const
const risk = { key: 'risk', control: 'number', label: 'Risk' } as const

/** A purchase: finance above 10,000, the vice president above 100,000, counsel by the risk that a review finds. */
const definition: FlowDefinition = {
  schemaVersion: 2,
  steps: [
    { key: 'request', targets: [{ starter: 'starter' }], fields: [total] },
    { key: 'manager', targets: [{ user: 'diane' }], fields: [total], outcomes: ['approve'] },
    // The reviewer sees the risk and not the total.
    { key: 'review', targets: [{ user: 'ravi' }], fields: [risk], outcomes: ['approve'] },
    { key: 'finance', targets: [], skipWhen: upTo('total', 10_000), outcomes: ['approve'] },
    { key: 'executive', targets: [], skipWhen: upTo('total', 100_000), outcomes: ['approve'] },
    { key: 'counsel', targets: [], skipWhen: upTo('risk', 3), outcomes: ['approve'] },
    { key: 'order', targets: [], outcomes: ['approve'] },
  ],
}

const at = (currentStep: string, values: Readonly<Record<string, JsonValue>>): ProjectedInstance =>
  ({
    instanceId: 'one',
    flow: 'purchase',
    definitionVersion: 'hash-1',
    starter: 'monica',
    submitted: true,
    currentStep,
    values,
    assignees: [
      { step: 'manager', target: { user: 'diane' }, members: ['diane'] },
      { step: 'review', target: { user: 'ravi' }, members: ['ravi'] },
    ],
  }) as unknown as ProjectedInstance
const log: Log = []

const seenBy = (person: string, instance: ProjectedInstance) => {
  const view = readInstance(person, instance, { flow: 'purchase', definition, log, grants: [] })
  if (view === undefined) throw new Error(`${person} reads nothing`)
  return {
    place: `${view.status.step} of ${view.status.totalSteps}`,
    out: view.tracker.filter((step) => step.notNeeded).map((step) => step.key),
    path: pathOf(view.tracker).map((step) => step.key),
  }
}

/** The steps that the answers leave out after an open step. */
const out = (step: string, known: Readonly<Record<string, JsonValue>>): readonly string[] =>
  [...comingSkips(definition, step, known)].flatMap(([key, skips]) => (skips ? [key] : []))

test('VT-1 VT-2 a coming step whose skip condition holds is not needed and does not count', () => {
  const open = at('manager', { total: 62_592 })
  expect(seenBy('diane', open)).toEqual({
    place: '2 of 6',
    out: ['executive'],
    path: ['request', 'manager', 'review', 'finance', 'counsel', 'order'],
  })
  expect(seenBy('monica', open).out).toEqual(['executive'])
  expect(seenBy('diane', at('manager', { total: 900 })).place).toBe('2 of 5')
  // A later answer changes the path: it is said as it stands now.
  expect(seenBy('diane', at('manager', { total: 100_001 }))).toMatchObject({
    place: '2 of 7',
    out: [],
  })
})

test('WF-1 what the path says is what the route does', () => {
  for (const value of [900, 10_000, 10_001, 62_592, 100_000, 100_001]) {
    const data = { total: value, risk: 5 }
    const skipped = routeAfter(definition, 'review', data, 'approve').skipped.map(
      ({ step }) => step
    )
    const told = out('manager', data)
    expect(told.slice(0, skipped.length), String(value)).toEqual(skipped)
  }
})

test('WF-1 an answer that nobody gave yet leaves the step on the path', () => {
  expect(out('manager', { total: 900, risk: null })).toEqual(['finance', 'executive'])
  expect(out('manager', { total: 900, risk: 2 })).toContain('counsel')
  // Nothing tells which answers a TypeScript rule reads.
  const [first, ...rest] = definition.steps
  const typed = { ...rest[2], skipWhen: { ts: '(data) => data.total < 5' } }
  expect(comingSkips({ ...definition, steps: [first, typed] }, 'request', { total: 1 }).size).toBe(
    0
  )
})

test('WF-3 a step that was skipped before a return comes when the new answers ask for it', () => {
  const event = (type: string, payload: Record<string, JsonValue>) =>
    ({
      operationId: type,
      type,
      at: 1,
      seq: 1,
      payload: { instanceId: 'one', ...payload },
    }) as never
  const returned = [
    event('step.completed@1', {
      step: 'review',
      currentStep: 'order',
      skipped: [{ step: 'executive', condition: upTo('total', 100_000) }],
    }),
    event('step.sent-back@1', { from: 'order', to: 'manager' }),
  ]
  const states = (total: number): unknown =>
    trackerOf(at('manager', { total }), definition, returned, { total })[4]
  expect(states(62_592)).toMatchObject({ key: 'executive', state: 'skipped' })
  expect(states(150_000)).toEqual({ key: 'executive', state: 'not-reached' })
})

test('I8 the path tells a reader nothing about an answer that they may not see', () => {
  const small = seenBy('ravi', at('review', { total: 900 }))
  const large = seenBy('ravi', at('review', { total: 900_000 }))
  expect(small).toEqual(large)
  expect(small).toMatchObject({ place: '3 of 7', out: [] })
})

test('VT-7 a row of the list counts the same steps as the page, and nothing without the answers', () => {
  const row = (known?: Readonly<Record<string, JsonValue>>) =>
    boardRow(at('manager', {}) as never, {
      definition,
      log,
      now: 0,
      ...(known === undefined ? {} : { known }),
    })
  expect(row({ total: 62_592 })).toMatchObject({ stepIndex: 2, stepCount: 6 })
  expect(row({ total: 62_592 }).steps[4]).toEqual({
    key: 'executive',
    state: 'not-reached',
    notNeeded: true,
  })
  expect(row()).toMatchObject({ stepIndex: 2, stepCount: 7 })
})
