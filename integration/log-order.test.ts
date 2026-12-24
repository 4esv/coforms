import { afterAll, beforeAll, expect, test } from 'vitest'
import {
  appendOperation,
  appendSeedRun,
  createDatabaseIfMissing,
  createPool,
  exportStore,
  importStore,
  readHead,
  readLog,
  rebuild,
  runMigrations,
} from '../server/db.js'
import { createHub, followLog } from '../server/realtime.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// Issue #260, #295, I3, I4, RT-1: the log shows its events in the order of
// `seq`, a reader that continues after the last event it saw misses none, a
// lost database connection ends nothing, and a restore never makes a message
// of the past due again. The suite needs PostgreSQL only.

const url = databaseUrlForRun(testDatabaseUrl(), 'log_order')
const restoredUrl = databaseUrlForRun(testDatabaseUrl(), 'log_restored')
let pool: ReturnType<typeof createPool>

const drop = (): void => {
  for (const each of [url, restoredUrl]) {
    const name = new URL(each).pathname.slice(1)
    queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
  }
}
const titled = (id: string) => ({
  id,
  type: 'config.flow.title@1',
  at: 1,
  actor: 'user:ana',
  payload: { flow: 'trip', title: id },
})
const until = async (done: () => boolean): Promise<void> => {
  for (let waited = 0; !done() && waited < 8000; waited += 20) {
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

beforeAll(async () => {
  drop()
  await createDatabaseIfMissing(url)
  pool = createPool(url)
  await runMigrations(pool)
})

afterAll(async () => {
  await pool?.end()
  drop()
})

test('#260 I4 an event shows only after every event before it', async () => {
  await appendOperation(pool, titled('first'))
  // The projection of a title waits here, after its event took a `seq`.
  const blocker = await pool.connect()
  await blocker.query('begin')
  await blocker.query('lock table flows in exclusive mode')
  const slow = appendOperation(pool, titled('second'))
  await new Promise((resolve) => setTimeout(resolve, 200))
  const quick = appendOperation(pool, { ...titled('third'), type: 'test.noted@1' })
  await new Promise((resolve) => setTimeout(resolve, 200))
  // A follower that read the third event now would never see the second.
  const early = (await readLog(pool)).map((event) => event.operationId)
  await blocker.query('commit')
  blocker.release()
  await Promise.all([slow, quick])
  expect(early).toEqual(['first'])
  expect((await readLog(pool)).map((event) => event.operationId)).toEqual([
    'first',
    'second',
    'third',
  ])
})

test('#260 I4 the log read again holds what is new, and follows another log under the same pool', async () => {
  const before = await readLog(pool)
  expect(await readLog(pool)).toBe(before)
  await appendOperation(pool, titled('later'))
  const after = await readLog(pool)
  expect(after.map((event) => event.operationId)).toEqual([
    ...before.map((event) => event.operationId),
    'later',
  ])
  expect(await readHead(pool)).toBe(after.at(-1)?.seq)
  await pool.query('truncate events restart identity')
  expect(await readLog(pool)).toEqual([])
  for (const id of ['x', 'y']) await appendOperation(pool, titled(id))
  expect((await readLog(pool)).map((event) => event.operationId)).toEqual(['x', 'y'])
})

test('RT-1 a lost database connection neither ends the process nor the notifications', async () => {
  const published: string[] = []
  const hub = createHub()
  hub.configure({
    authenticate: async () => undefined,
    authorize: async () => 'ok',
    head: () => readHead(pool),
  })
  const off = hub.subscribe({ flow: 'trip' }, (message) => published.push(String(message.seq)))
  const stop = await followLog(hub, pool)
  const { seq: first } = await appendOperation(pool, titled('before'))
  await until(() => published.length === 1)
  queryDatabase(
    testDatabaseUrl(),
    `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${new URL(url).pathname.slice(1)}'`
  )
  await new Promise((resolve) => setTimeout(resolve, 200))
  const { seq: second } = await appendOperation(pool, titled('while away'))
  await until(() => published.length === 2)
  const { seq: third } = await appendOperation(pool, titled('after'))
  await until(() => published.length === 3)
  expect(published).toEqual([first, second, third].map(String))
  off()
  await stop()
})

test('#295 I3 a rebuild and a restore leave a suppressed message suppressed at every moment', async () => {
  const start = {
    id: 'start-1',
    type: 'instance.started@1',
    at: 1,
    actor: 'user:ana',
    payload: {
      instanceId: 'inst-1',
      flow: 'trip',
      definitionVersion: 'none',
      currentStep: 'review',
      starter: 'user:ana',
      assignees: [],
      submitted: true,
      outbox: [
        {
          operation: 'task-assigned',
          target: 'connector-smtp',
          payload: { to: 'user:lee', step: 'review' },
        },
      ],
    },
  }
  await appendSeedRun(pool, [start], [], { history: true })
  const states = async (from: typeof pool): Promise<readonly string[]> =>
    (await from.query<{ status: string }>('select status from outbox')).rows.map((r) => r.status)
  expect(await states(pool)).toEqual(['suppressed'])
  await rebuild(pool)
  expect(await states(pool)).toEqual(['suppressed'])

  await createDatabaseIfMissing(restoredUrl)
  const restored = createPool(restoredUrl)
  try {
    await runMigrations(restored)
    const backup = await exportStore(pool, 'test', 1)
    const seen = new Set<string>()
    let watching = true
    const watcher = (async () => {
      while (watching) for (const state of await states(restored)) seen.add(state)
    })()
    await importStore(restored, backup)
    await states(restored)
    watching = false
    await watcher
    for (const state of await states(restored)) seen.add(state)
    expect([...seen]).toEqual(['suppressed'])
    expect(await readLog(restored)).toEqual(await readLog(pool))
  } finally {
    await restored.end()
  }
})

test('I14 the log keeps when the server received a change, through a backup too', async () => {
  await appendOperation(pool, { ...titled('dated-back'), receivedAt: 7_000 })
  await appendOperation(pool, titled('of-the-server'))
  const read = (events: readonly { operationId: string; receivedAt?: number }[]) =>
    events
      .filter((event) => /dated|server/.test(event.operationId))
      .map((event) => event.receivedAt)
  expect(read(await readLog(pool))).toEqual([7_000, undefined])
  const { events } = await exportStore(pool, 'test', 1)
  expect(read(JSON.parse(JSON.stringify(events)))).toEqual([7_000, undefined])
})
