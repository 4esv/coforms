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

test('ID-7 a reset starts the demo again while it is read, and a follower goes on', async () => {
  const hub = createHub()
  const published: string[] = []
  hub.configure({
    authenticate: async () => undefined,
    authorize: async () => 'ok',
    head: () => readHead(pool),
  })
  const off = hub.subscribe({ flow: 'trip' }, (message) => published.push(String(message.seq)))
  const stop = await followLog(hub, pool)
  const before = await addresses()
  const head = await readHead(pool)
  await createDirectoryUser(config, { email: 'visitor@example.org', displayName: 'A Visitor' })

  let reading = true
  let reads = 0
  let slowest = 0
  const reader = (async () => {
    while (reading) {
      const at = Date.now()
      expect((await listFlowSummaries(pool)).length).toBeGreaterThan(0)
      slowest = Math.max(slowest, Date.now() - at)
      reads += 1
    }
  })()
  await resetDemo(config, pool)
  reading = false
  await reader
  const { seq } = await appendOperation(pool, titled('after the reset'))
  await vi.waitFor(() => expect(published).toEqual([String(seq)]))
  off()

  expect(reads).toBeGreaterThan(10)
  expect(slowest).toBeLessThan(1500)
  expect(await addresses()).toEqual(before)
  expect((await readLog(pool))[0]?.seq).toBeGreaterThan(head)
  await stop()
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
