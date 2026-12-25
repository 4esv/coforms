import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { type FlowDefinition, parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { instanceOf } from '../engine/instances.js'
import type { Event } from '../engine/operation.js'
import {
  appendOperation,
  createDatabaseIfMissing,
  createPool,
  fireDueTimers,
  readLog,
  readUnroutableRows,
  rebuild,
  runMigrations,
} from '../server/db.js'
import { newOperationId } from '../server/ids.js'
import { grantsFor, resolveClientOperation, resolverFor } from '../server/intents.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// S11, S13, S17, SE-3, SE-5, I3, I10, WF-3, WF-5: a request that comes to the
// same step a second time, over the store. What fired before or what the step
// lacked before must not hide what is true now.

const NAME = databaseUrlForRun(testDatabaseUrl(), 'rounds')
const drop = () =>
  queryDatabase(
    testDatabaseUrl(),
    `drop database if exists "${new URL(NAME).pathname.slice(1)}" with (force)`
  )
const MINUTE = 60_000

let pool: Pool

const review = (slug: string, step: object): readonly [string, FlowDefinition] => [
  slug,
  parse(
    JSON.stringify({
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [{ key: 'why', control: 'text' }],
          editable: ['why'],
        },
        { key: 'review', outcomes: ['approve', 'send_back'], reminderMinutes: 10, ...step },
      ],
    })
  ),
]

async function post(actor: string, type: string, payload: object, at = Date.now()): Promise<Event> {
  const log = await readLog(pool)
  const result = resolveClientOperation(
    {
      log,
      principal: { id: actor, groups: [] },
      grants: grantsFor(log, { id: actor, groups: [] }),
      resolver: (starter, data) => resolverFor(starter, data, new Map(), new Map()),
      now: () => at,
    },
    { id: newOperationId(), type, at, payload }
  )
  if (!('operation' in result)) throw new Error(`${type}: ${result.error}`)
  await appendOperation(pool, result.operation)
  return (await readLog(pool)).at(-1) as Event
}

async function act(actor: string, type: string, instanceId: string, more: object, at?: number) {
  const { version = 0 } = instanceOf(await readLog(pool), instanceId) ?? {}
  const seen = type === 'step.claimed@1' ? { expectedVersion: version } : { version }
  return post(actor, type, { instanceId, ...seen, ...more }, at)
}

async function submitted(flow: string, at: number): Promise<string> {
  const instanceId = crypto.randomUUID()
  const values = { why: 'It is old' }
  await post('sam', 'instance.started@1', { flow, instanceId, values }, at)
  await act('sam', 'instance.submitted@1', instanceId, { values: {} }, at)
  return instanceId
}

/** When each reminder about a request went out, in minutes from a moment. */
async function reminded(id: string, from: number): Promise<readonly number[]> {
  const { rows } = await pool.query<{ fired_at: string }>(
    `select fired_at from timers where instance_id = $1 and kind = 'reminder'
       and fired_at is not null order by fired_at`,
    [id]
  )
  return rows.map((row) => Math.round((Number(row.fired_at) - from) / MINUTE))
}

beforeAll(async () => {
  drop()
  await createDatabaseIfMissing(NAME)
  pool = createPool(NAME)
  await runMigrations(pool)
  const deps = { clock: () => 1, ids: newOperationId }
  for (const [slug, definition] of [
    review('open', { targets: [{ user: 'lee' }] }),
    review('due', { targets: [{ user: 'lee' }], deadlineMinutes: 30 }),
    review('short', { targets: [{ user: 'lee' }], completion: { count: 2 } }),
    review('nobody', { targets: [{ team: 'none-yet' }] }),
  ]) {
    const pushed = push(createFlow(slug), definition, deps, 'priya')
    await appendOperation(pool, pushed.operation)
    await appendOperation(pool, publish(pushed.flow, deps, 'priya').operation)
    const scopes = ['step.outcome:approve', 'step.outcome:send_back']
    for (const payload of [
      { principal: 'sam', scopes: ['instance.start'], resource: `flow:${slug}` },
      { principal: 'lee', scopes, resource: `flow:${slug}` },
    ]) {
      const operation = { id: newOperationId(), type: 'config.grant.changed@1', at: 1 }
      await appendOperation(pool, { ...operation, actor: 'priya', payload })
    }
  }
}, 60_000)

afterAll(async () => {
  await pool?.end()
  drop()
})

test.fails.each([
  ['open', 'without a deadline', [10, 20, 60, 70]],
  ['due', 'with one', [10, 20, 60, 70]],
])(
  'SE-3 I3 WF-3 a request that came back and was sent again reminds anew, on a step %s (%s)',
  async (flow, _, expected) => {
    const start = Date.now()
    const id = await submitted(flow, start)
    for (const minute of [10, 20]) await fireDueTimers(pool, start + minute * MINUTE)
    await act('lee', 'step.claimed@1', id, {}, start + 25 * MINUTE)
    const back = { to: 'request', comment: 'Say more' }
    await act('lee', 'step.sent-back@1', id, back, start + 25 * MINUTE)
    await act('sam', 'instance.submitted@1', id, { values: {} }, start + 50 * MINUTE)
    for (const minute of [60, 70]) await fireDueTimers(pool, start + minute * MINUTE)
    expect(await reminded(id, start)).toEqual(expected)
    // Each reminder went out one time, and a rebuild finds the same (I3, I4).
    await rebuild(pool)
    await fireDueTimers(pool, start + 70 * MINUTE)
    expect(await reminded(id, start)).toEqual(expected)
  }
)

test.fails.each(['short', 'nobody'])(
  'I10 AS-5 WF-5 a withdrawal that is undone leaves a request that waits for too few people in the queue (%s)',
  async (flow) => {
    const id = await submitted(flow, Date.now())
    const queued = async () => (await readUnroutableRows(pool)).some((row) => row.instanceId === id)
    expect(await queued()).toBe(true)
    await act('sam', 'instance.withdrawn@1', id, { reason: 'Not now' })
    expect(await queued()).toBe(false)
    await act('sam', 'instance.undone@1', id, { reason: 'Now' })
    expect(instanceOf(await readLog(pool), id)?.queue).toBe('queue:unroutable')
    expect(await queued()).toBe(true)
    await rebuild(pool)
    expect(await queued()).toBe(true)
  }
)
