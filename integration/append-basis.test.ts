import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Config, defaultConfig } from '../server/config.js'
import {
  appendOperation,
  basisOf,
  createDatabaseIfMissing,
  createPool,
  readLog,
  runMigrations,
  StaleBasis,
} from '../server/db.js'
import { createDirectoryUser } from '../server/demoDirectory.js'
import { useDirectoryPool } from '../server/directory.js'
import { createApp } from '../server/http.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// Issue #293, ADR 0017, I1, I4, I5, I8, S03: a write lands only on what it was
// decided on. The suite sends requests at the same time to the real
// application over PostgreSQL and the demo directory.

const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'append_basis')
const config: Config = {
  ...defaultConfig,
  databaseUrl,
  identity: { provider: 'demo', demoKey: '' },
}
let pool: ReturnType<typeof createPool>
let app: ReturnType<typeof createApp>

const drop = (): void => {
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

type Answer = { readonly status: number; readonly body: Record<string, unknown> }
type Client = {
  readonly id: string
  readonly send: (method: string, path: string, body?: unknown) => Promise<Answer>
  readonly operation: (type: string, payload: object, id?: string) => Promise<Answer>
}

async function person(displayName: string): Promise<Client> {
  const email = `${displayName.toLowerCase()}@example.org`
  const { id } = await createDirectoryUser(config, { email, displayName })
  const opened = await app.request('/api/v1/auth/demo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal: id }),
  })
  const { csrfToken } = (await opened.json()) as { csrfToken: string }
  const cookie = opened.headers.get('set-cookie')?.split(';')[0] ?? ''
  const send: Client['send'] = async (method, path, body) => {
    const response = await app.request(path, {
      method,
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: (await response.json()) as Answer['body'] }
  }
  return {
    id,
    send,
    operation: (type, payload, operationId = crypto.randomUUID()) =>
      send('POST', '/api/v1/operations', { id: operationId, type, at: Date.now(), payload }),
  }
}

const granted = (principal: string, scopes: readonly string[], resource: string) =>
  appendOperation(pool, {
    id: crypto.randomUUID(),
    type: 'config.grant.changed@1',
    at: 1,
    actor: 'setup',
    payload: { principal, scopes, resource },
  })

const definition = (summary: string, reason: string) => ({
  schemaVersion: 2,
  steps: [
    {
      key: 'request',
      targets: [],
      visible: ['summary', 'reason'],
      editable: ['summary', 'reason'],
      fields: [
        { key: 'summary', control: 'text', label: summary },
        { key: 'reason', control: 'text', label: reason },
      ],
    },
    { key: 'review', targets: [{ user: 'someone' }], outcomes: ['approve', 'reject'] },
  ],
})

let ana: Client
let lee: Client

beforeAll(async () => {
  drop()
  await createDatabaseIfMissing(databaseUrl)
  pool = createPool(databaseUrl)
  await runMigrations(pool)
  useDirectoryPool(config, pool)
  app = createApp(config, pool)
  ana = await person('Ana')
  lee = await person('Lee')
  for (const { id } of [ana, lee]) {
    await granted(id, ['flow.build', 'flow.edit', 'flow.read', 'instance.start'], 'flow:trip')
  }
})

afterAll(async () => {
  await pool?.end()
  drop()
})

test('S03 two writes of one draft at the same moment never lose one of them', async () => {
  const created = await ana.send('POST', '/api/v1/flows', { slug: 'trip' })
  expect(created.status).toBe(201)
  for (let round = 0; round < 10; round += 1) {
    const base = await ana.send('PUT', '/api/v1/flows/trip/draft', {
      version: 1,
      definition: definition('Summary', 'Reason'),
      baseHash: (await ana.send('GET', '/api/v1/flows/trip/draft')).body.draftHash,
    })
    expect(base.status, JSON.stringify(base.body)).toBe(200)
    const write = (client: Client, body: object) =>
      client.send('PUT', '/api/v1/flows/trip/draft', {
        version: 1,
        definition: body,
        baseHash: base.body.draftHash,
      })
    const answers = await Promise.all([
      write(ana, definition('Ana changed', 'Reason')),
      write(lee, definition('Summary', 'Lee changed')),
    ])
    const text = JSON.stringify((await ana.send('GET', '/api/v1/flows/trip/draft')).body.definition)
    // Both landed, or one was told to read again. Nobody is told 200 and then loses the change.
    const kept = [text.includes('Ana changed'), text.includes('Lee changed')]
    expect(kept).toEqual(answers.map((answer) => answer.status === 200))
    for (const answer of answers) {
      if (answer.status !== 200) expect(answer.body.code).toBe('version-stale')
    }
  }
})

test('S03 of two creations of one flow at the same moment one lands', async () => {
  for (const { id } of [ana, lee]) await granted(id, ['flow.build'], 'flow:twice')
  const answers = await Promise.all(
    [ana, lee].map((client) => client.send('POST', '/api/v1/flows', { slug: 'twice' }))
  )
  expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409])
})

test('I8 nobody starts an instance on the id of another, one after the other or at once', async () => {
  await ana.send('PUT', '/api/v1/flows/trip/draft', {
    version: 1,
    definition: definition('Summary', 'Reason'),
  })
  const published = await ana.send('POST', '/api/v1/flows/trip/publish', { version: 1 })
  expect(published.status, JSON.stringify(published.body)).toBe(200)
  const start = (client: Client, instanceId: string, id?: string) =>
    client.operation('instance.started@1', { flow: 'trip', instanceId, values: {} }, id)
  const operationId = crypto.randomUUID()
  expect((await start(ana, 'inst-1', operationId)).status).toBe(201)
  expect((await start(lee, 'inst-1')).status).toBe(409)
  // A retry of the same operation is the same start (I1); under another person it is refused.
  expect((await start(ana, 'inst-1', operationId)).status).toBe(201)
  expect((await start(lee, 'inst-1', operationId)).status).toBe(409)
  const both = await Promise.all([start(ana, 'inst-2'), start(lee, 'inst-2')])
  expect(both.map((answer) => answer.status).sort()).toEqual([201, 409])
  const rows = await pool.query("select starter from instances where id = 'inst-1'")
  expect(rows.rows).toEqual([{ starter: ana.id }])
  expect((await start(lee, '../x')).status).toBe(400)
})

test('I6 the time of an operation is never ahead of the server', async () => {
  const answer = await ana.send('POST', '/api/v1/operations', {
    id: crypto.randomUUID(),
    type: 'instance.started@1',
    at: 4e12,
    payload: { flow: 'trip', instanceId: 'inst-3', values: { summary: 'x' } },
  })
  expect(answer.status).toBe(201)
  expect(answer.body.at).toBeLessThanOrEqual(Date.now())
  const nul = await ana.operation('draft.edited@1', {
    instanceId: 'inst-3',
    values: { summary: 'a\u0000b' },
  })
  expect(nul.status).toBe(400)
})

test('I8 a grant that is revoked before the append refuses the operation that was decided on it', async () => {
  const log = await readLog(pool)
  await appendOperation(pool, {
    id: crypto.randomUUID(),
    type: 'config.grant.changed@1',
    at: 1,
    actor: 'setup',
    payload: { principal: lee.id, scopes: ['x'], resource: 'flow:trip', change: 'revoked' },
  })
  const late = { id: 'late', type: 'test.noted@1', at: 1, payload: { instanceId: 'inst-1' } }
  await expect(appendOperation(pool, late, basisOf(log, ['inst-1']))).rejects.toThrow(StaleBasis)
  const now = basisOf(await readLog(pool), ['inst-1'])
  expect((await appendOperation(pool, late, now)).inserted).toBe(true)
})
