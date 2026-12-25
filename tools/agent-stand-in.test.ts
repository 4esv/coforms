import { expect, test } from 'vitest'
import { instanceOf } from '../engine/instances.js'
import { timeline } from '../engine/timeline.js'
import {
  agentOf,
  DANA,
  DAY,
  formOf,
  ID,
  LIN,
  LINS,
  NOON,
  OKAFOR,
  OKAFORS,
  SAM,
  SLUG,
  world,
} from './standInWorld.js'

// Issues #315 and #318, S19, S21, AG-1 to AG-4, AS-8, ADR 0035, ADR 0038: an
// agent of a person who stands in for somebody. Okafor is away, Lin stands in
// for them, and each of the two has an agent.

const BY_NAME = formOf({
  targets: [{ user: OKAFOR }],
  fields: [
    { key: 'summary', control: 'text' },
    { key: 'verdict', control: 'text' },
    { key: 'mark', control: 'signature' },
  ],
  editable: ['verdict', 'mark'],
})
const GROUP = formOf({
  targets: [{ user: OKAFOR }, { user: DANA }],
  completion: 'all',
  fields: [{ key: 'summary', control: 'text' }],
})

const REFUSED = { status: 403, code: 'agent-refused' }

test('#318 AG-3 AS-8 no agent sets, changes or ends an absence, for whomever it acts', () => {
  const at = world(BY_NAME)
  const absence = at.log().find(({ type }) => type === 'config.absence.changed@1')?.operationId
  const type = 'config.absence.changed@1'
  const period = { standIn: DANA, from: '2026-08-01', until: '2026-08-02' }
  for (const [person, agent] of [
    [OKAFOR, OKAFORS],
    [LIN, LINS],
  ] as const) {
    expect(at.post(person, type, { change: 'set', ...period }, agent)).toMatchObject(REFUSED)
    expect(at.post(person, type, { change: 'changed', absence, ...period }, agent)).toMatchObject(
      REFUSED
    )
    expect(at.post(person, type, { change: 'ended', absence }, agent)).toMatchObject(REFUSED)
  }
  expect(at.log().filter((event) => event.type === type)).toHaveLength(1)
})

test('#318 AG-4 AS-8 the agent of a stand-in prepares for the task of the person who is away, and the record names all three', () => {
  const at = world(BY_NAME)
  expect(at.prepare(LIN, LINS, { values: { verdict: 'Fine' } })).toHaveProperty('operation')
  const prepared = at.last()
  expect(prepared).toMatchObject({
    actor: LIN,
    via: LINS.id,
    payload: { step: 'advisor', forPerson: LIN, standsFor: OKAFOR, outcome: 'approve' },
  })
  expect(timeline([prepared])).toMatchObject([{ actor: LIN, via: LINS.id, standsFor: OKAFOR }])
  expect(at.view(LIN)?.prepared).toMatchObject([
    { forPerson: LIN, standsFor: OKAFOR, outcome: 'approve', values: { verdict: 'Fine' } },
  ])
  // The task did not move, and it is still the one of Okafor.
  expect(instanceOf(at.log(), ID)?.holder).toBeUndefined()
  expect(at.reads(LIN).map(({ type }) => type)).toContain('task.prepared@1')
  expect(at.reads(SAM).map(({ type }) => type)).not.toContain('task.prepared@1')

  at.claim(LIN)
  const decision = {
    outcome: 'approve',
    comment: 'Within the limit',
    values: { verdict: 'Fine' },
    prepared: { id: prepared.operationId },
  }
  expect(at.act(LIN, 'step.completed@1', decision)).toHaveProperty('operation')
  expect(at.last()).toMatchObject({
    actor: LIN,
    payload: {
      standsFor: OKAFOR,
      prepared: { id: prepared.operationId, changed: false },
    },
  })
})

test('#318 AG-4 AS-8 the agent of a stand-in proposes only what the person who is away may choose, and signs nothing', () => {
  const at = world(BY_NAME)
  expect(at.prepare(LIN, LINS, { outcome: 'reject' })).toMatchObject({ status: 403 })
  expect(at.prepare(LIN, LINS, { values: { mark: { at: 1 } } })).toMatchObject({ status: 403 })
  // Another form of the key: the request is not there.
  expect(at.prepare(LIN, agentOf('of-lin', { flows: ['travel'] }))).toMatchObject({ status: 400 })
  // Without the absence there is no task that Lin could decide on.
  expect(world(BY_NAME, { away: false }).prepare(LIN, LINS)).toMatchObject({ status: 403 })
})

test('#318 AG-4 AS-8 I6 when the period ends, so does the use of what was prepared in it', () => {
  const at = world(BY_NAME)
  at.prepare(LIN, LINS)
  const { operationId } = at.last()
  expect(at.view(LIN)?.prepared).toHaveLength(1)
  // It is for the stand-in. The person who is away has it in the history only.
  expect(at.view(OKAFOR)?.prepared).toBeUndefined()
  expect(at.reads(OKAFOR).map(({ type }) => type)).toContain('task.prepared@1')
  at.now = NOON + 20 * DAY
  expect(at.view(LIN)).toBeUndefined()
  expect(at.prepare(LIN, LINS)).toMatchObject({ status: 403 })
  const dismissed = at.act(LIN, 'task.prepared-dismissed@1', { prepared: operationId })
  expect(dismissed).toMatchObject({ status: 409 })
  // Lin gets the task in their own name later: the old proposal was for another place.
  at.claim(OKAFOR)
  const named = { outcome: 'approve', values: {}, prepared: { id: operationId } }
  expect(at.act(OKAFOR, 'step.completed@1', named)).toMatchObject({ status: 400 })
  expect(at.act(OKAFOR, 'step.completed@1', { outcome: 'approve', values: {} })).toHaveProperty(
    'operation'
  )
})

test('#318 AG-4 AS-7 AS-8 in a group the proposal is for the decision of the person who is away', () => {
  const at = world(GROUP)
  expect(at.prepare(LIN, LINS)).toHaveProperty('operation')
  const { operationId } = at.last()
  expect(at.last()).toMatchObject({ payload: { forPerson: LIN, standsFor: OKAFOR } })
  const decision = { outcome: 'approve', prepared: { id: operationId } }
  expect(at.act(LIN, 'step.decided@1', decision)).toHaveProperty('operation')
  expect(at.last()).toMatchObject({
    payload: { standsFor: OKAFOR, prepared: { id: operationId, changed: true } },
  })
  expect(at.prepare(LIN, LINS)).toMatchObject({ status: 409 })

  // The other way round: Okafor decides from the road, and nothing is left to prepare.
  const other = world(GROUP)
  other.prepare(LIN, LINS)
  other.prepare(OKAFOR, OKAFORS)
  expect(other.view(DANA)?.prepared).toMatchObject([{ forPerson: OKAFOR }])
  expect(other.view(LIN)?.prepared).toHaveLength(2)
  expect(other.act(OKAFOR, 'step.decided@1', { outcome: 'approve' })).toHaveProperty('operation')
  expect(other.view(DANA)?.prepared).toBeUndefined()
  expect(other.view(LIN)).toBeUndefined()
  // And what the agent of Okafor prepared is out of the way when Lin decides for them.
  const third = world(GROUP)
  third.prepare(OKAFOR, OKAFORS)
  third.act(LIN, 'step.decided@1', { outcome: 'approve' })
  expect(third.view(DANA)?.prepared).toBeUndefined()
})

test('#318 AG-1 AS-8 an agent of the person who is away gets nothing new', () => {
  const [before, during] = [world(BY_NAME, { away: false }), world(BY_NAME)]
  for (const at of [before, during]) {
    // Something of Lin, which Okafor has nothing to do with.
    at.post(DANA, 'config.grant.changed@1', {
      principal: LIN,
      scopes: ['instance.start'],
      resource: `flow:${SLUG}`,
    })
    const own = { flow: SLUG, instanceId: 'of-lin', values: { summary: 'mine' } }
    at.post(LIN, 'instance.started@1', own)
  }
  const tries = (at: ReturnType<typeof world>) =>
    [
      at.prepare(OKAFOR, OKAFORS, { instanceId: 'of-lin', version: 0 }),
      at.act(OKAFOR, 'step.claimed@1', { expectedVersion: at.version() }, OKAFORS),
      at.act(OKAFOR, 'step.completed@1', { outcome: 'approve', values: {} }, OKAFORS),
      at.prepare(OKAFOR, OKAFORS),
    ].map((result) => ('operation' in result ? 'done' : result.status))
  expect(tries(during)).toEqual(tries(before))
  expect(tries(during).at(-1)).toBe('done')
  // Its proposal is for Okafor. The stand-in reads it with the task, and cannot use it.
  expect(during.last()).toMatchObject({ actor: OKAFOR, payload: { forPerson: OKAFOR } })
  expect(during.last().payload).not.toHaveProperty('standsFor')
  expect(during.view(LIN)?.prepared).toMatchObject([{ forPerson: OKAFOR }])
  during.claim(LIN)
  const named = {
    outcome: 'approve',
    values: {},
    prepared: { id: during.log().at(-2)?.operationId },
  }
  expect(during.act(LIN, 'step.completed@1', named)).toMatchObject({ status: 400 })
})
