import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { type Config, defaultConfig } from '../server/config.js'
import {
  appendOperation,
  createPool,
  exportStore,
  listFlowSummaries,
  readHead,
  readLog,
  rebuild,
  runMigrations,
} from '../server/db.js'
import { resetDemo, restoreDemo } from '../server/demo/reset.js'
import { createDirectoryUser, useDirectoryPool } from '../server/demoDirectory.js'
import { claimStore, listDirectoryUsers, releaseDirectoryPool } from '../server/directory.js'
import { createHub, followLog } from '../server/realtime.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// ID-7, DE-4, DE-5: a demo starts again from nothing, or from its backup,
// while people read it.

const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'demo_reset')
const name = new URL(databaseUrl).pathname.slice(1)
const config: Config = {
  ...defaultConfig,
  databaseUrl,
  identity: { provider: 'demo', demoKey: '' },
}
let pool: Pool

beforeAll(async () => {
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
  queryDatabase(testDatabaseUrl(), `create database "${name}"`)
  pool = createPool(databaseUrl)
  useDirectoryPool(config, pool)
  await runMigrations(pool)
  await claimStore(pool, config)
  await resetDemo(config, pool)
})
afterAll(async () => {
  releaseDirectoryPool(config, pool)
  await pool.end()
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
})

const titled = (id: string) => ({
  id,
  type: 'config.flow.title@1',
  at: 1,
  actor: 'user:ana',
  payload: { flow: 'trip', title: id },
})

const addresses = async () => (await listDirectoryUsers(config)).map((person) => person.email)

/**
 * Do something while a follower and a reader hold connections, and give both
 * back whatever happens: the end of the suite waits for every connection, so
 * one that a failed assertion left behind would stop it for good.
 */
async function whileRead<T>(
  work: (published: readonly string[], stopReading: () => Promise<Reads>) => Promise<T>
): Promise<T> {
  const hub = createHub()
  const published: string[] = []
  hub.configure({
    authenticate: async () => undefined,
    authorize: async () => 'ok',
    head: () => readHead(pool),
  })
  const off = hub.subscribe({ flow: 'trip' }, (message) => published.push(String(message.seq)))
  const stop = await followLog(hub, pool)
  let reading = true
  const reader = (async (): Promise<Reads> => {
    const found = { reads: 0, slowest: 0 }
    while (reading) {
      const at = Date.now()
      expect((await listFlowSummaries(pool)).length).toBeGreaterThan(0)
      found.slowest = Math.max(found.slowest, Date.now() - at)
      found.reads += 1
    }
    return found
  })()
  const stopReading = (): Promise<Reads> => {
    reading = false
    return reader
  }
  try {
    return await work(published, stopReading)
  } finally {
    off()
    await Promise.allSettled([stopReading(), stop()])
  }
}
type Reads = { readonly reads: number; readonly slowest: number }

test('ID-7 a reset starts the demo again while it is read, and a follower goes on', async () => {
  const before = await addresses()
  const head = await readHead(pool)
  await createDirectoryUser(config, { email: 'visitor@example.org', displayName: 'A Visitor' })

  await whileRead(async (published, stopReading) => {
    await resetDemo(config, pool)
    const { reads, slowest } = await stopReading()
    const { seq } = await appendOperation(pool, titled('after the reset'))
    await vi.waitFor(() => expect(published).toEqual([String(seq)]))
    expect(reads).toBeGreaterThan(10)
    expect(slowest).toBeLessThan(1500)
  })
  expect(await addresses()).toEqual(before)
  expect((await readLog(pool))[0]?.seq).toBeGreaterThan(head)
})

test('#316 ID-7 DE-4 a reset at night records nothing that is still to come', async () => {
  const night = new Date().setHours(3, 20, 0, 0)
  vi.useFakeTimers({ toFake: ['Date'], now: night })
  try {
    await resetDemo(config, pool)
  } finally {
    vi.useRealTimers()
  }
  const later = (await readLog(pool)).filter((event) => event.at > night)
  expect(later.map(({ type, at }) => [type, new Date(at).toISOString()])).toEqual([])
})

test('ID-7 a failed assertion while the demo is read leaves no connection behind', async () => {
  const failed = whileRead(async () => expect('this').toBe('that'))
  await expect(failed).rejects.toThrow('that')
  expect(pool.totalCount - pool.idleCount).toBe(0)
})

test('ID-7 DE-5 a backup of a demo brings back its people and its log', async () => {
  await createDirectoryUser(config, { email: 'kept@example.org', displayName: 'Kept Person' })
  const people = await listDirectoryUsers(config)
  const log = await readLog(pool)
  const backup = JSON.parse(
    JSON.stringify(await exportStore(pool, '0.0.0', Date.now(), { demo: true }))
  )
  await resetDemo(config, pool)
  expect(await addresses()).not.toContain('kept@example.org')
  await restoreDemo(config, pool, backup)
  expect(await listDirectoryUsers(config)).toEqual(people)
  expect((await readLog(pool)).slice(0, log.length)).toEqual(log)
  expect(await rebuild(pool)).toBeGreaterThanOrEqual(log.length)
})

test('ID-7 I4 the store of an installation is never replaced', async () => {
  const keycloak: Config = { ...config, identity: { provider: 'keycloak', demoKey: '' } }
  await expect(resetDemo(keycloak, pool)).rejects.toThrow('only a demo')
  const { demoDirectory: _, ...other } = await exportStore(pool, '0.0.0', Date.now(), {
    demo: true,
  })
  await expect(restoreDemo(config, pool, other)).rejects.toThrow('no demo people')
})
