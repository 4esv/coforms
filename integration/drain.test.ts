import { afterAll, beforeAll, expect, test } from 'vitest'
import { defaultConfig } from '../server/config.js'
import { createDatabaseIfMissing, createPool, runMigrations } from '../server/db.js'
import { serveHttp } from '../server/http.js'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'

// DE-3: a server says that it serves, and then it can stop. The listener opens
// while the log is read, so the event of it must not be missed.

const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'drain')
const name = new URL(databaseUrl).pathname.slice(1)
const drop = () =>
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)

beforeAll(async () => {
  drop()
  await createDatabaseIfMissing(databaseUrl)
  const pool = createPool(databaseUrl)
  await runMigrations(pool)
  await pool.end()
})
afterAll(drop)

test('DE-3 the server resolves once it listens, and drains', async () => {
  const port = await freePort()
  const service = await serveHttp({
    ...defaultConfig,
    databaseUrl,
    httpAddr: `127.0.0.1:${port}`,
    identity: { provider: 'demo', demoKey: '' },
  })
  expect(service.port).toBe(port)
  expect((await fetch(`http://127.0.0.1:${port}/readyz`)).status).toBe(200)
  await service.close()
}, 20_000)
