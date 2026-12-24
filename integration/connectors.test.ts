import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createOutboxOperation } from '../engine/outbox.js'
import { appendOperation, createPool } from '../server/db.js'
import { passwordToken } from './auth.js'
import { databaseUrlForRun, freePort, queryDatabase, testConfig } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// Issue #84, SE-6, I3, I13, ADR 0015: an administrator configures a connector
// over the API, and the worker delivers a write that fails once. The retry
// carries the same idempotency key, each attempt is on the log, and the secret
// reaches the other system and nowhere else.

const RUN = randomUUID().slice(0, 8)
const ADMIN_EMAIL = `connector-admin-${RUN}@test.local`
const ADMIN_PASSWORD = 'connector-admin-password-84'
const SECRET = `Bearer integration-secret-${RUN}`
const REPO = join(import.meta.dirname, '..')

const calls: { readonly key: string; readonly authorization: string }[] = []

let other: Server
let service: CoformsProcess
let dir = ''
let configPath = ''
let databaseUrl = ''
let publicUrl = ''
let otherOrigin = ''

beforeAll(async () => {
  const config = testConfig()
  dir = mkdtempSync(join(tmpdir(), 'coforms-connectors-'))
  configPath = join(dir, 'coforms.toml')
  databaseUrl = databaseUrlForRun(config.databaseUrl)
  publicUrl = `http://127.0.0.1:${await freePort()}`
  // The other system fails the first call and takes the retry.
  other = createServer((request, response) => {
    calls.push({
      key: String(request.headers['idempotency-key']),
      authorization: String(request.headers.authorization),
    })
    response.writeHead(calls.length === 1 ? 500 : 200).end()
  })
  other.listen(0, '127.0.0.1')
  await once(other, 'listening')
  const address = other.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  otherOrigin = `http://127.0.0.1:${address.port}`
  service = await startCoforms(
    [
      'init',
      ...['--config', configPath, '--database-url', databaseUrl, '--public-url', publicUrl],
      ...['--admin-email', ADMIN_EMAIL, '--admin-password', ADMIN_PASSWORD],
      ...['--keycloak-url', config.keycloakUrl, '--keycloak-realm', config.realm],
      ...['--keycloak-admin-user', config.keycloakAdmin],
      ...['--keycloak-admin-password', config.keycloakAdminPassword],
      ...['--smtp-url', config.smtpUrl, '--mail-from', config.mailFrom, '--no-open'],
    ],
    publicUrl
  )
}, 180_000)

afterAll(async () => {
  await service?.stop()
  other?.close()
  if (dir !== '') rmSync(dir, { recursive: true, force: true })
})

async function post(token: string, payload: Record<string, unknown>) {
  const response = await fetch(`${publicUrl}/api/v1/operations`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      id: randomUUID(),
      type: 'config.connector.changed@1',
      at: Date.now(),
      payload,
    }),
  })
  return { status: response.status, body: await response.text() }
}

function configured() {
  return {
    connector: 'sis',
    change: 'configured',
    definition: {
      kind: 'http',
      url: otherOrigin,
      secret: 'sis',
      operations: [{ name: 'enroll', method: 'POST', path: '/enroll' }],
    },
  }
}

test('#84 SE-6 a user without org.connectors gets 403, and an administrator configures', async () => {
  const config = testConfig()
  const seeded = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      join(REPO, 'cli', 'main.ts'),
      'seed',
      'demo',
      '--config',
      configPath,
      '--json',
    ],
    { cwd: REPO, encoding: 'utf8' }
  )
  expect(seeded.status, seeded.stderr).toBe(0)
  const [user] = (JSON.parse(seeded.stdout) as { users: { email: string; password: string }[] })
    .users
  const outsider = await passwordToken(config, user.email, user.password)
  expect((await post(outsider, configured())).status).toBe(403)

  const admin = await passwordToken(config, ADMIN_EMAIL, ADMIN_PASSWORD)
  const answer = await post(admin, configured())
  expect(answer.status, answer.body).toBe(201)
  expect(JSON.parse(answer.body).payload.definition.operations[0].access).toBe('write')
})

test('#84 SE-6 I3 I13 a failing write is retried with the same key and each call is logged', async () => {
  const [instanceId] = queryDatabase(databaseUrl, 'select id from instances limit 1')
  const operationId = randomUUID()
  const pool = createPool(databaseUrl)
  try {
    await appendOperation(
      pool,
      createOutboxOperation(
        'test.connector-requested@1',
        { instanceId },
        [{ operation: 'connector:sis.enroll', target: 'sis', payload: { step: 'request' } }],
        { clock: () => Date.now(), ids: () => operationId }
      )
    )
  } finally {
    await pool.end()
  }
  const worker = spawn(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), 'worker', '--config', configPath],
    {
      cwd: REPO,
      stdio: ['ignore', 'ignore', 'pipe'],
      env: {
        ...process.env,
        COFORMS_CONNECTOR_SECRETS: JSON.stringify({
          sis: { authorization: SECRET, origin: otherOrigin },
        }),
      },
    }
  )
  let stderr = ''
  worker.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  const row = () =>
    queryDatabase(
      databaseUrl,
      `select status, attempts from outbox where id = '${operationId}:0'`
    )[0]
  try {
    for (let tries = 0; tries < 120 && row() !== 'sent\t2'; tries += 1) await delay(250)
  } finally {
    worker.kill('SIGTERM')
    await once(worker, 'exit')
  }
  expect(row(), stderr).toBe('sent\t2')
  expect(calls).toEqual([
    { key: `${operationId}:0`, authorization: SECRET },
    { key: `${operationId}:0`, authorization: SECRET },
  ])
  const outcomes = queryDatabase(
    databaseUrl,
    "select payload->>'outcome' from events where type = 'connector.called@1' order by seq"
  )
  expect(outcomes).toEqual(['http 500', 'sent'])
  const stored = queryDatabase(
    databaseUrl,
    'select payload::text from events union all select payload::text from outbox'
  ).join('\n')
  expect(stored).not.toContain('integration-secret')
  expect(stderr).not.toContain('integration-secret')
  expect(service.stderr()).not.toContain('integration-secret')
})

test('#85 SE-7 S16 A2 the worker makes no call that an undo cancelled', async () => {
  const [instanceId] = queryDatabase(databaseUrl, 'select id from instances limit 1')
  const undone = randomUUID()
  const standing = randomUUID()
  const pool = createPool(databaseUrl)
  try {
    for (const id of [undone, standing]) {
      await appendOperation(
        pool,
        createOutboxOperation(
          'test.connector-requested@1',
          { instanceId },
          [{ operation: 'connector:sis.enroll', target: 'sis', payload: { step: 'request' } }],
          { clock: () => Date.now(), ids: () => id }
        )
      )
    }
    // The compensating event names the first request. It goes straight to the
    // log, so that no projection needs a real action to fold out.
    await pool.query(
      `insert into events (operation_id, type, at, payload)
       select $1, 'event.undone@1', $2, jsonb_build_object('eventId', seq)
         from outbox where id = $3`,
      [randomUUID(), Date.now(), `${undone}:0`]
    )
  } finally {
    await pool.end()
  }
  const before = calls.length
  const worker = spawn(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), 'worker', '--config', configPath],
    {
      cwd: REPO,
      stdio: 'ignore',
      env: {
        ...process.env,
        COFORMS_CONNECTOR_SECRETS: JSON.stringify({
          sis: { authorization: SECRET, origin: otherOrigin },
        }),
      },
    }
  )
  const row = (id: string) =>
    queryDatabase(databaseUrl, `select status, attempts from outbox where id = '${id}:0'`)[0]
  try {
    for (let tries = 0; tries < 120 && row(standing) !== 'sent\t1'; tries += 1) await delay(250)
  } finally {
    worker.kill('SIGTERM')
    await once(worker, 'exit')
  }
  expect(row(standing)).toBe('sent\t1')
  expect(row(undone)).toBe('queued\t0')
  expect(calls.slice(before).map((call) => call.key)).toEqual([`${standing}:0`])
})
