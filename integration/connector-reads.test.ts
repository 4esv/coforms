import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { json, passwordToken } from './auth.js'
import { databaseUrlForRun, freePort, queryDatabase, testConfig } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// Issue #79, FM-6, I7, I13: a form gets its option list and its default from
// the reads of a SQL connector, the engine checks a value against them, and an
// operation that writes never runs for a form.

const RUN = randomUUID().slice(0, 8)
const ADMIN_EMAIL = `reads-admin-${RUN}@test.local`
const ADMIN_PASSWORD = 'connector-reads-password-79'

let service: CoformsProcess
let dir = ''
let databaseUrl = ''
let publicUrl = ''
let token = ''

beforeAll(async () => {
  const config = testConfig()
  dir = mkdtempSync(join(tmpdir(), 'coforms-reads-'))
  databaseUrl = databaseUrlForRun(config.databaseUrl)
  publicUrl = `http://127.0.0.1:${await freePort()}`
  // The connector reads the server's own database, which `init` creates.
  process.env.COFORMS_CONNECTOR_SECRETS = JSON.stringify({ records: { url: databaseUrl } })
  service = await startCoforms(
    [
      'init',
      ...['--config', join(dir, 'coforms.toml'), '--database-url', databaseUrl],
      ...['--public-url', publicUrl],
      ...['--admin-email', ADMIN_EMAIL, '--admin-password', ADMIN_PASSWORD],
      ...['--keycloak-url', config.keycloakUrl, '--keycloak-realm', config.realm],
      ...['--keycloak-admin-user', config.keycloakAdmin],
      ...['--keycloak-admin-password', config.keycloakAdminPassword],
      '--no-open',
    ],
    publicUrl
  )
  token = await passwordToken(config, ADMIN_EMAIL, ADMIN_PASSWORD)
}, 180_000)

afterAll(async () => {
  delete process.env.COFORMS_CONNECTOR_SECRETS
  await service?.stop()
  if (dir !== '') rmSync(dir, { recursive: true, force: true })
})

async function send(path: string, method: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { authorization: `Bearer ${token}` }
  if (body !== undefined) headers['content-type'] = 'application/json'
  return fetch(`${publicUrl}${path}`, { method, headers, body: JSON.stringify(body) })
}

async function ok<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return json<T>(await send(path, method, body), `${method} ${path}`)
}

function intent(type: string, payload: Record<string, unknown>) {
  return { id: randomUUID(), type, at: Date.now(), payload }
}

test('#79 FM-6 a connector read supplies the options and the default of a form', async () => {
  await ok(
    '/api/v1/operations',
    'POST',
    intent('config.connector.changed@1', {
      connector: 'records',
      change: 'configured',
      definition: {
        kind: 'sql',
        dialect: 'postgres',
        secret: 'records',
        operations: [
          {
            name: 'advisors',
            access: 'read',
            query: "select a from (values ('lee'), ('sam')) v(a)",
          },
          { name: 'term', access: 'read', query: "select '2027 spring'" },
          { name: 'purge', query: 'delete from events where false' },
        ],
      },
    })
  )
  const slug = `reads-${RUN}`
  await ok('/api/v1/flows', 'POST', { slug })
  const definition = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'advisor', control: 'select', optionsFrom: 'records.advisors' },
          { key: 'term', control: 'text', valueFrom: 'records.term' },
          { key: 'purged', control: 'text', valueFrom: 'records.purge' },
        ],
      },
    ],
  }
  await ok(`/api/v1/flows/${slug}/draft`, 'PUT', { version: 1, definition })
  await ok(`/api/v1/flows/${slug}/publish`, 'POST', { version: 1 })

  const flow = await ok<{ form: unknown }>(`/api/v1/flows/${slug}`)
  expect(flow.form).toEqual({
    options: { advisor: ['lee', 'sam'] },
    defaults: { term: '2027 spring' },
  })

  const instanceId = randomUUID()
  const start = intent('instance.started@1', { flow: slug, instanceId, values: {} })
  await ok('/api/v1/operations', 'POST', start)
  const view = await ok<{
    version: number
    values: Record<string, unknown>
    fields: { key: string; options?: string[] }[]
  }>(`/api/v1/instances/${instanceId}`)
  expect(view.values).toEqual({ term: '2027 spring' })
  expect(view.fields.find((field) => field.key === 'advisor')?.options).toEqual(['lee', 'sam'])

  const submit = (advisor: string) =>
    send(
      '/api/v1/operations',
      'POST',
      intent('instance.submitted@1', { instanceId, version: view.version, values: { advisor } })
    )
  expect((await submit('mallory')).status).toBe(409)
  const accepted = await submit('sam')
  expect(accepted.status, await accepted.text()).toBe(201)

  const called = queryDatabase(
    databaseUrl,
    "select distinct payload->>'operation' || ' ' || (payload->>'outcome') from events where type = 'connector.called@1' order by 1"
  )
  expect(called).toEqual(['connector:records.advisors sent', 'connector:records.term sent'])
}, 60_000)

test('#88 DR-2 a dry run executes the reads and shows each write as what would have been sent', async () => {
  const slug = `rehearsal-${RUN}`
  await ok('/api/v1/flows', 'POST', { slug })
  const definition = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [{ key: 'term', control: 'text', valueFrom: 'records.term' }],
        calls: [
          { operation: 'records.advisors' },
          { operation: 'records.purge', params: { term: { var: 'term' } } },
        ],
      },
    ],
  }
  await ok(`/api/v1/flows/${slug}/draft`, 'PUT', { version: 1, definition })
  const before = queryDatabase(databaseUrl, 'select count(*) from outbox')

  const run = await ok<{ reads: unknown; writes: unknown }>(
    `/api/v1/flows/${slug}/dry-run`,
    'POST',
    { data: {} }
  )
  expect(run.reads).toEqual([
    { operation: 'connector:records.advisors', step: 'request', params: {}, outcome: 'sent' },
  ])
  expect(run.writes).toEqual([
    { operation: 'connector:records.purge', step: 'request', params: { term: '2027 spring' } },
  ])

  expect(queryDatabase(databaseUrl, 'select count(*) from outbox')).toEqual(before)
  const purged = queryDatabase(
    databaseUrl,
    "select count(*) from events where type = 'connector.called@1' and payload->>'operation' = 'connector:records.purge'"
  )
  expect(purged).toEqual(['0'])
}, 60_000)
