import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Config, defaultConfig } from '../server/config.js'
import {
  appendOperation,
  createDatabaseIfMissing,
  createPool,
  rebuild,
  runMigrations,
} from '../server/db.js'
import { createDirectoryUser } from '../server/demoDirectory.js'
import { useDirectoryPool } from '../server/directory.js'
import { createApp } from '../server/http.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// S16, A2, SE-1, SE-2, ADR 0018: the undo of a rejection and the starter's
// email about it. The suite sends requests to the real application over
// PostgreSQL and the demo directory, and plays the worker on the outbox.

const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'undo_mail')
const config: Config = {
  ...defaultConfig,
  databaseUrl,
  identity: { provider: 'demo', demoKey: '' },
}
let pool: ReturnType<typeof createPool>
let app: ReturnType<typeof createApp>
let sam: Awaited<ReturnType<typeof person>>
let lee: Awaited<ReturnType<typeof person>>

const drop = (): void => {
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

async function person(displayName: string) {
  const email = `${displayName.toLowerCase()}@example.org`
  const { id } = await createDirectoryUser(config, { email, displayName })
  const opened = await app.request('/api/v1/auth/demo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal: id }),
  })
  const { csrfToken } = (await opened.json()) as { csrfToken: string }
  const cookie = opened.headers.get('set-cookie')?.split(';')[0] ?? ''
  const send = async (method: string, path: string, body?: object) => {
    const response = await app.request(path, {
      method,
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const answer = (await response.json()) as Record<string, unknown>
    expect(response.ok, JSON.stringify(answer)).toBe(true)
    return answer
  }
  const act = async (type: string, payload: object) =>
    send('POST', '/api/v1/operations', {
      id: crypto.randomUUID(),
      type,
      at: Date.now(),
      payload,
    })
  return { id, send, act }
}

beforeAll(async () => {
  drop()
  await createDatabaseIfMissing(databaseUrl)
  pool = createPool(databaseUrl)
  await runMigrations(pool)
  useDirectoryPool(config, pool)
  app = createApp(config, pool)
  sam = await person('Sam')
  lee = await person('Lee')
  for (const { id } of [sam, lee]) {
    const scopes = ['flow.build', 'flow.edit', 'flow.read', 'instance.start', 'step.outcome:reject']
    await appendOperation(pool, {
      id: crypto.randomUUID(),
      type: 'config.grant.changed@1',
      at: 1,
      actor: 'setup',
      payload: { principal: id, scopes, resource: 'flow:trip' },
    })
  }
  const definition = {
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }], fields: [], editable: [] },
      {
        key: 'review',
        targets: [{ user: lee.id }],
        outcomes: ['approve', 'reject'],
        transitions: { reject: { end: 'rejected' } },
      },
    ],
  }
  await lee.send('POST', '/api/v1/flows', { slug: 'trip' })
  await lee.send('PUT', '/api/v1/flows/trip/draft', { version: 1, definition })
  await lee.send('POST', '/api/v1/flows/trip/publish', { version: 1 })
})

afterAll(async () => {
  await pool?.end()
  drop()
})

/** Sam's request, rejected by Lee, whose email the worker did or did not send, and the undo. */
async function rejectAndUndo(instanceId: string, sent: boolean) {
  await sam.act('instance.started@1', { flow: 'trip', instanceId, values: {} })
  await sam.act('instance.submitted@1', { instanceId, version: 0, values: {} })
  await lee.act('step.claimed@1', { instanceId, expectedVersion: 1 })
  const { seq } = await lee.act('step.completed@1', {
    instanceId,
    version: 2,
    outcome: 'reject',
    values: {},
  })
  if (sent) await pool.query("update outbox set status = 'sent' where seq = $1", [seq])
  await lee.act('event.undone@1', { instanceId, version: 3, eventId: seq, reason: 'Wrong one' })
  return mailOf(instanceId)
}

async function mailOf(instanceId: string) {
  const result = await pool.query<{ effect: string; to: string; status: string }>(
    `select effect, payload->>'to' as to, status from outbox
     where instance_id = $1 and effect <> 'send-assignment' order by seq`,
    [instanceId]
  )
  return result.rows
}

test('S16 A2 the starter who read that their request was rejected reads that it was undone', async () => {
  const mail = [
    { effect: 'send-ended', to: sam.id, status: 'sent' },
    { effect: 'send-undone', to: sam.id, status: 'queued' },
  ]
  expect(await rejectAndUndo('told', true)).toEqual(mail)
  await rebuild(pool)
  expect(await mailOf('told')).toEqual(mail)
})

test('S16 a rejection that is undone before its email went out is never sent', async () => {
  const mail = [{ effect: 'send-ended', to: sam.id, status: 'suppressed' }]
  expect(await rejectAndUndo('untold', false)).toEqual(mail)
  await rebuild(pool)
  expect(await mailOf('untold')).toEqual(mail)
})
