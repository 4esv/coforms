import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { awayAt } from '../engine/absence.js'
import type { ActingAgent } from '../engine/agents.js'
import { parse } from '../engine/definition.js'
import { createFlow, publish, publishedFlow, push } from '../engine/flow.js'
import { instanceOf } from '../engine/instances.js'
import type { Event } from '../engine/operation.js'
import {
  appendOperation,
  createDatabaseIfMissing,
  createPool,
  exportStore,
  importStore,
  readInboxRows,
  readLog,
  rebuild,
  runMigrations,
} from '../server/db.js'
import { newOperationId } from '../server/ids.js'
import { grantsFor, resolveClientOperation, resolverFor } from '../server/intents.js'
import { standInRows } from '../server/standing.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// Issues #315, #317 and #318, DE-5, I4, I14: the migrations on a store that the
// release 0.1.0 filled, and on an empty one. The projections of the old store
// stay as they are, and what came since works on its requests.

const MIGRATIONS = join(import.meta.dirname, '..', 'server', 'migrations')
const FILES = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith('.sql'))
  .sort()
const OLD = FILES.filter((name) => name < '0010')
const versionsOf = (files: readonly string[]) => files.map((name) => name.replace(/\.sql$/, ''))

const NAMES = ['upgrade_old', 'upgrade_empty'] as const
const urlOf = (name: string) => databaseUrlForRun(testDatabaseUrl(), name)
const drop = (name: string) => {
  const database = new URL(urlOf(name)).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${database}" with (force)`)
}

let old: Pool
let empty: Pool

beforeAll(async () => {
  for (const name of NAMES) {
    drop(name)
    await createDatabaseIfMissing(urlOf(name))
  }
  ;[old, empty] = NAMES.map((name) => createPool(urlOf(name))) as [Pool, Pool]
  for (const file of OLD) await old.query(readFileSync(join(MIGRATIONS, file), 'utf8'))
  await old.query(readFileSync(join(import.meta.dirname, 'fixtures', 'store-0.1.0.sql'), 'utf8'))
})

afterAll(async () => {
  await Promise.all([old?.end(), empty?.end()])
  for (const name of NAMES) drop(name)
})

/** Post one intent, as the server does, and answer its event. */
async function post(
  pool: Pool,
  actor: string,
  type: string,
  payload: Record<string, unknown>,
  agent?: ActingAgent
): Promise<Event> {
  const log = await readLog(pool)
  const now = Date.now()
  const result = resolveClientOperation(
    {
      log,
      principal: { id: actor, groups: [], ...(agent === undefined ? {} : { agent }) },
      grants: grantsFor(log, { id: actor, groups: [] }),
      resolver: (starter, data) =>
        resolverFor(starter, data, new Map([['office', ['lee']]]), new Map()),
      now: () => now,
    },
    { id: newOperationId(), type, at: now, payload }
  )
  if (!('operation' in result)) throw new Error(`${type}: ${result.error}`)
  await appendOperation(pool, result.operation)
  return (await readLog(pool)).at(-1) as Event
}

const versionOf = async (pool: Pool, id: string) =>
  instanceOf(await readLog(pool), id)?.version ?? 0

const helper: ActingAgent = {
  id: 'helper',
  name: 'Desk helper',
  may: ['read', 'prepare'],
  flows: ['*'],
  expiresAt: Date.now() + 600_000,
}

const today = () => new Date().toISOString().slice(0, 10)

/** Every projection that a person reads from, in an order that does not depend on the way there. */
async function projections(pool: Pool): Promise<Readonly<Record<string, unknown>>> {
  const read = async (sql: string) => (await pool.query(sql)).rows as readonly unknown[]
  return {
    instances: await read(
      'select id, status, current_step, holder, version, submitted, done from instances order by id'
    ),
    tasks: await read('select id, holder, state, assignees, completion from tasks order by id'),
    absences: await read(
      'select id, person, stand_in, starts_at, ends_at from absences order by id'
    ),
    timers: await read(
      'select id, fire_at, fired_at, cancelled_at, payload from timers order by id'
    ),
    grants: await read('select principal, resource, scopes from grants order by 1, 2, 3'),
    numbers: await read('select instance_id, number from request_numbers order by 1'),
  }
}

test('DE-5 every migration runs in order, on an empty store and on one of 0.1.0', async () => {
  expect(await runMigrations(empty)).toEqual(versionsOf(FILES))
  expect(await runMigrations(old)).toEqual(versionsOf(FILES.slice(OLD.length)))
  for (const pool of [empty, old]) expect(await runMigrations(pool)).toEqual([])
})

test('DE-5 I4 S19 S21 a request of 0.1.0 gets a stand-in and an agent, and a rebuild agrees', async () => {
  expect((await readInboxRows(old, 'available', 'okafor')).map((row) => row.instanceId)).toEqual([
    'waits',
  ])
  expect((await readInboxRows(old, 'my', 'okafor')).map((row) => row.instanceId)).toEqual([
    'claimed',
  ])
  const period = { change: 'set', standIn: 'lin', from: today(), until: today() }
  await post(old, 'okafor', 'config.absence.changed@1', period)
  const log = await readLog(old)
  expect(awayAt(log, Date.now())).toHaveLength(1)
  const rows = await Promise.all(
    (['available', 'my'] as const).map((tab) => standInRows(old, log, tab, 'lin', Date.now()))
  )
  expect(rows.flat().map((row) => [row.instanceId, row.standsFor])).toEqual([
    ['waits', 'okafor'],
    ['claimed', 'okafor'],
  ])

  const at = { instanceId: 'claimed', version: await versionOf(old, 'claimed') }
  const because = [{ field: 'summary' }]
  const proposal = { ...at, outcome: 'approve', because }
  const prepared = await post(old, 'lin', 'task.prepared@1', proposal, helper)
  expect(prepared).toMatchObject({ actor: 'lin', via: 'helper', payload: { standsFor: 'okafor' } })
  const decision = { ...at, outcome: 'approve', values: {}, prepared: { id: prepared.operationId } }
  await post(old, 'lin', 'step.completed@1', decision)

  const live = await projections(old)
  await rebuild(old)
  expect(await projections(old)).toEqual(live)
})

test('DE-5 I4 S19 S20 S21 a form of 0.1.0 gets parts, with a stand-in and an agent in one of them', async () => {
  const published = publishedFlow(await readLog(old), 'overload')
  if (published === undefined) throw new Error('the form of 0.1.0 is gone')
  const before = published.definition
  const {
    targets: _,
    editable: __,
    ...advisor
  } = before.steps.find(({ key }) => key === 'advisor') as unknown as Record<string, unknown>
  const steps = before.steps.map((step) =>
    step.key !== 'advisor'
      ? step
      : {
          ...step,
          targets: undefined,
          editable: undefined,
          reminderMinutes: 60,
          parts: [
            { key: 'advice', targets: [{ user: 'okafor' }] },
            { key: 'office', targets: [{ team: 'office' }] },
          ],
        }
  )
  const flow = { ...createFlow('overload'), versions: [published] }
  const deps = { clock: () => Date.now(), ids: newOperationId }
  const definition = parse(JSON.stringify({ ...before, schemaVersion: 2, steps }))
  const pushed = push(flow, definition, deps, 'dana')
  await appendOperation(old, pushed.operation)
  await appendOperation(old, publish(pushed.flow, deps, 'dana').operation)

  const start = { flow: 'overload', instanceId: 'parts', values: { summary: 'Two more courses' } }
  await post(old, 'sam', 'instance.started@1', start)
  await post(old, 'sam', 'instance.submitted@1', { instanceId: 'parts', version: 0, values: {} })
  const at = async () => ({ instanceId: 'parts', version: await versionOf(old, 'parts') })
  const because = [{ field: 'summary' }]
  const proposal = { ...(await at()), part: 'advice', outcome: 'approve', because }
  const prepared = await post(old, 'lin', 'task.prepared@1', proposal, helper)
  expect(prepared.payload).toMatchObject({ part: 'advice', standsFor: 'okafor' })
  const decided = await post(old, 'lin', 'step.decided@1', {
    ...(await at()),
    outcome: 'approve',
    part: 'advice',
    prepared: { id: prepared.operationId },
  })
  expect(decided.payload).toMatchObject({
    part: 'advice',
    standsFor: 'okafor',
    approvedParts: ['advice'],
    prepared: { changed: false },
  })
  const live = await projections(old)
  await rebuild(old)
  expect(await projections(old)).toEqual(live)
})

test('DE-5 I4 AG-2 AS-8 a backup of the upgraded store goes into an empty one, whole', async () => {
  const backup = JSON.parse(JSON.stringify(await exportStore(old, 'test', 1)))
  // The agent stands beside the payload of an event, so an older CoForms must refuse the file.
  expect(backup.format).toBe(3)
  await importStore(empty, backup)
  expect(await readLog(empty)).toEqual(await readLog(old))
  expect(await projections(empty)).toEqual(await projections(old))
})
