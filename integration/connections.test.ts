import { spawnSync } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { changeConnector } from '../engine/connector.js'
import { parse } from '../engine/definition.js'
import { createFlow, publish, push } from '../engine/flow.js'
import { addGrant } from '../engine/grants.js'
import { type Config, loadConfig } from '../server/config.js'
import { appendOperation, createPool } from '../server/db.js'
import { startWorker } from '../server/worker.js'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// SE-6, SE-7, FM-6, I3, I8, I13, ADR 0023: the way a person takes, without a
// browser. An administrator connects a webhook and a chat, a step sends to
// both, the first try fails, and a person sends it again. The receiver checks
// the signature. The demo directory signs people in without an identity
// provider; a worker of an ordinary installation makes the calls, because a
// demo makes none, which is the last test.

const REPO = join(import.meta.dirname, '..')
const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'connections')
const directory = mkdtempSync(join(tmpdir(), 'coforms-connections-'))
const KEY = 'a signing key of the suite'
const CHAT = '/services/T0/B0/of-the-suite'

type Received = { url: string; body: string; signature: string; key: string }
const received: Received[] = []
let broken = true
let other: Server
let otherOrigin = ''
let origin = ''
let service: CoformsProcess | undefined
let flags: readonly string[] = []

function drop(): void {
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

function coforms(args: readonly string[]): void {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args],
    { cwd: REPO, encoding: 'utf8' }
  )
  expect(result.status, result.stderr).toBe(0)
}

beforeAll(async () => {
  drop()
  other = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    if (request.method === 'GET') {
      response.writeHead(200, { 'content-type': 'application/json' }).end('["Biology","History"]')
      return
    }
    received.push({
      url: request.url ?? '',
      body,
      signature: String(request.headers['x-coforms-signature'] ?? ''),
      key: String(request.headers['idempotency-key']),
    })
    response.writeHead(broken && request.url === '/hook' ? 503 : 200).end('ok')
  })
  other.listen(0, '127.0.0.1')
  await once(other, 'listening')
  const address = other.address()
  if (address === null || typeof address === 'string') throw new Error('no port')
  otherOrigin = `http://127.0.0.1:${address.port}`
  origin = `http://127.0.0.1:${await freePort()}`
  flags = [
    ...['--config', join(directory, 'coforms.toml'), '--public-url', origin],
    ...['--database-url', databaseUrl, '--identity-provider', 'demo'],
    ...['--keycloak-url', 'http://127.0.0.1:1'],
  ]
  coforms(['init', '--no-serve', '--admin-email', 'admin@demo.local', ...flags])
  coforms(['seed', 'demo', ...flags])
  service = await startCoforms(['serve', ...flags], origin)
}, 120_000)

afterAll(async () => {
  await service?.stop()
  other?.close()
  rmSync(directory, { recursive: true, force: true })
  drop()
})

type Person = {
  readonly id: string
  readonly get: (path: string) => Promise<Response>
  readonly post: (path: string, body?: unknown) => Promise<Response>
  readonly operate: (type: string, payload: Record<string, unknown>) => Promise<Response>
}

async function signIn(principal: string): Promise<Person> {
  const chosen = await fetch(`${origin}/api/v1/auth/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ principal }),
  })
  expect(chosen.status, await chosen.clone().text()).toBeLessThan(400)
  const cookie = chosen.headers
    .getSetCookie()
    .map((entry) => entry.split(';')[0])
    .join('; ')
  const get = (path: string) => fetch(`${origin}/api/v1${path}`, { headers: { cookie } })
  const session = (await (await get('/session')).json()) as {
    principal: { id: string }
    csrfToken: string
  }
  const send = (method: string, path: string, body: unknown, token = session.csrfToken) =>
    fetch(`${origin}/api/v1${path}`, {
      method,
      headers: { cookie, origin, 'content-type': 'application/json', 'x-csrf-token': token },
      body: JSON.stringify(body ?? {}),
    })
  return {
    id: session.principal.id,
    get,
    post: (path, body) => send('POST', path, body),
    operate: (type, payload) =>
      send('POST', '/operations', { id: randomUUID(), type, at: Date.now(), payload }),
  }
}

/** A worker of an installation that is no demo, with the secrets of its configuration. */
function worker(provider: 'keycloak' | 'demo') {
  const config = loadConfig(new Map([['--config', [join(directory, 'coforms.toml')]]]), {})
  return startWorker({
    ...config,
    identity: { ...config.identity, provider },
    directory: { ...config.directory, syncSeconds: 0 },
    connectorSecrets: {
      hook: { origin: otherOrigin, signingKey: KEY },
      chat: { origin: otherOrigin, path: CHAT },
    },
  } as Config)
}

async function until<T>(read: () => Promise<T | undefined>): Promise<T> {
  for (let tries = 0; tries < 160; tries += 1) {
    const value = await read()
    if (value !== undefined) return value
    await delay(250)
  }
  throw new Error('it did not happen in time')
}

type Call = { id: string; operation: string; status: string; attempts: number; lastError?: string }

/** Configure a connector as the server of an ordinary installation records it. */
async function connect(actor: string, connector: string, definition: Record<string, unknown>) {
  const pool = createPool(databaseUrl)
  try {
    const grant = { principal: actor, resource: 'org', scopes: ['org.connectors'] }
    const deps = { clock: () => Date.now(), ids: () => randomUUID() }
    const change = { connector, change: 'configured', definition }
    await appendOperation(pool, changeConnector(change, actor, [grant], deps))
  } finally {
    await pool.end()
  }
}

let slug = ''

/** One submission of a form whose request sends to the webhook and the chat. */
async function submitOne(admin: Person): Promise<string> {
  if (slug === '') {
    slug = `told-${randomUUID().slice(0, 6)}`
    const cat = [
      { var: 'city' },
      ' is sent, No. ',
      { var: 'context.number' },
      ' ',
      { var: 'context.link' },
    ]
    const definition = {
      schemaVersion: 2,
      steps: [
        {
          key: 'request',
          targets: [{ starter: 'starter' }],
          fields: [{ key: 'city', control: 'text', label: 'City' }],
          editable: ['city'],
          calls: [
            {
              operation: 'hook.notify',
              params: { city: { var: 'city' }, form: { var: 'context.form' } },
            },
            { operation: 'chat.message', params: { text: { cat } } },
          ],
        },
      ],
    }
    await publishDefinition(admin.id, definition)
  }
  const instanceId = randomUUID()
  const started = await admin.operate('instance.started@1', { flow: slug, instanceId, values: {} })
  expect(started.status, await started.clone().text()).toBe(201)
  const sent = await admin.operate('instance.submitted@1', {
    instanceId,
    version: await versionOf(admin, instanceId),
    values: { city: 'Lyon' },
  })
  expect(sent.status, await sent.clone().text()).toBe(201)
  return instanceId
}

async function versionOf(person: Person, instanceId: string): Promise<number> {
  const read = await person.get(`/instances/${instanceId}`)
  return ((await read.json()) as { version: number }).version
}

/** Publish a form straight through the engine: the builder has suites of its own. */
async function publishDefinition(
  actor: string,
  definition: Record<string, unknown>
): Promise<void> {
  const pool = createPool(databaseUrl)
  const deps = { clock: () => Date.now(), ids: () => randomUUID() }
  const grant = {
    principal: actor,
    resource: `flow:${slug}`,
    scopes: ['flow.build', 'flow.edit', 'instance.start', 'instance.read', 'task.reassign'],
  }
  try {
    await appendOperation(pool, addGrant(grant, actor, deps))
    const pushed = push(createFlow(slug), parse(JSON.stringify(definition)), deps, actor, [grant])
    await appendOperation(pool, pushed.operation)
    await appendOperation(pool, publish(pushed.flow, deps, actor, [grant]).operation)
  } finally {
    await pool.end()
  }
}

test('SE-6 I8 a person connects a system, reads it and never sees a secret', async () => {
  const admin = await signIn('admin@demo.local')
  const people = (await (await admin.get('/session')).json()) as {
    people: { id: string }[]
  }
  const other = people.people.find((person) => person.id !== admin.id)
  const outsider = await signIn(other?.id ?? '')
  expect((await outsider.get('/connectors')).status).toBe(403)

  // Every visitor of a demo can be its administrator, so it takes no address from one.
  const definition = { kind: 'http', url: otherOrigin, operations: [] }
  const refused = await admin.operate('config.connector.changed@1', {
    connector: 'mine',
    change: 'configured',
    definition,
  })
  expect(refused.status).toBe(403)

  await connect(admin.id, 'hook', {
    kind: 'http',
    purpose: 'Tells the suite',
    url: otherOrigin,
    secret: 'hook',
    operations: [
      { name: 'notify', method: 'POST', path: '/hook' },
      { name: 'majors', access: 'read', method: 'GET', path: '/majors' },
    ],
  })
  await connect(admin.id, 'chat', {
    kind: 'http',
    url: otherOrigin,
    secret: 'chat',
    operations: [{ name: 'message', method: 'POST', path: '/', params: ['text'] }],
  })

  const [, listed] = (await (await admin.get('/connectors')).json()) as Record<string, unknown>[]
  expect(listed).toMatchObject({ name: 'hook', purpose: 'Tells the suite', secretReady: false })
  const write = await admin.post('/connectors/hook/operations/notify/try')
  expect(write.status).toBe(400)
  // The server that answers here is a demo, so it says that it asks nobody.
  const read = await admin.post('/connectors/hook/operations/majors/try')
  expect(read.status).toBe(200)
  expect(((await read.json()) as { outcome: string }).outcome).toContain('demo')
  expect(received).toEqual([])
})

test('SE-6 SE-7 I3 a step sends, a failure shows, and a person sends it again', async () => {
  const admin = await signIn('admin@demo.local')
  const instanceId = await submitOne(admin)
  const calls = async () =>
    (await (await admin.get(`/instances/${instanceId}/calls`)).json()) as Call[]
  expect((await calls()).map((call) => [call.operation, call.status])).toEqual([
    ['hook.notify', 'queued'],
    ['chat.message', 'queued'],
  ])
  const running = worker('keycloak')
  try {
    const failed = await until(async () =>
      (await calls()).find((call) => call.status === 'failed' && call.attempts === 5)
    )
    expect(failed).toMatchObject({ operation: 'hook.notify', lastError: 'http 503' })

    // The chat had its message at once, at the address that only the server knows.
    const message = received.find((request) => request.url === CHAT)
    expect(JSON.parse(message?.body ?? '{}').text).toMatch(/^Lyon is sent, No\. REQ-\d+ http:/)
    expect(message?.body).toContain(`${origin}/?flow=${slug}&instance=${instanceId}`)

    broken = false
    const again = await admin.post(`/instances/${instanceId}/calls/${failed.id}/retry`)
    expect(again.status, await again.clone().text()).toBe(200)
    await until(async () =>
      (await calls()).find((call) => call.id === failed.id && call.status === 'sent')
    )
    // What arrived cannot be sent twice.
    expect((await admin.post(`/instances/${instanceId}/calls/${failed.id}/retry`)).status).toBe(404)

    const hooks = received.filter((request) => request.url === '/hook')
    expect(hooks).toHaveLength(6)
    expect(new Set(hooks.map((request) => request.key)).size).toBe(1)
    const last = hooks.at(-1)
    expect(JSON.parse(last?.body ?? '')).toEqual({ city: 'Lyon', form: slug })
    const [, time, mac] = /^t=(\d+),v1=(\w+)$/.exec(last?.signature ?? '') ?? []
    expect(mac).toBe(createHmac('sha256', KEY).update(`${time}.${last?.body}`).digest('hex'))
  } finally {
    await running.stop()
  }
  const log = queryDatabase(databaseUrl, 'select type, payload::text from events order by seq')
  expect(log.filter((line) => line.startsWith('connector.retried@1'))).toHaveLength(1)
  expect(log.filter((line) => line.includes('"http 503"'))).toHaveLength(5)
  expect(log.join('\n')).not.toContain('of-the-suite')
  expect(log.join('\n')).not.toContain(KEY)
})

test('ID-7 a demo sends nothing, says so once and does not try again', async () => {
  const admin = await signIn('admin@demo.local')
  const instanceId = await submitOne(admin)
  const before = received.length
  const running = worker('demo')
  try {
    const calls = await until(async () => {
      const read = (await (await admin.get(`/instances/${instanceId}/calls`)).json()) as Call[]
      return read.every((call) => call.status === 'suppressed') ? read : undefined
    })
    expect(calls).toHaveLength(2)
    expect(calls[0]?.lastError).toContain('demo')
    expect(calls[0]?.attempts).toBe(1)
  } finally {
    await running.stop()
  }
  expect(received).toHaveLength(before)
})
