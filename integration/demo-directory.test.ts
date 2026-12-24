import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { defaultConfig } from '../server/config.js'
import { createPool, runMigrations } from '../server/db.js'
import { createApp } from '../server/http.js'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// Issue #291, ID-7, ADR 0016: a demo installation needs PostgreSQL and nothing
// else. The configuration names a Keycloak address where nothing listens, so
// any call to an identity provider fails the test. The suite drives the real
// binary: init, seed, the sign-in page, a choice, a switch, an action as each
// person, the key, and both refusals of a store of the other provider.

const REPO = join(import.meta.dirname, '..')
const KEY = 'a-demo-key-for-the-suite'

const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'demo_directory')
const otherDatabaseUrl = databaseUrlForRun(testDatabaseUrl(), 'demo_other')
const directory = mkdtempSync(join(tmpdir(), 'coforms-demo-'))
const credentials = join(directory, 'credentials.json')
let origin = ''
let service: CoformsProcess | undefined
let flags: readonly string[] = []

type Person = { readonly id: string; readonly displayName: string; readonly title?: string }
type Session = {
  readonly principal: Person
  readonly csrfToken: string
  readonly demo?: boolean
  readonly people?: readonly Person[]
}

/** Run one command of the binary and read its output. */
function coforms(args: readonly string[]) {
  const result = spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args],
    { cwd: REPO, encoding: 'utf8', env: { ...process.env, COFORMS_CREDENTIALS: credentials } }
  )
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** Drop the databases of an earlier run. */
function dropDatabases(): void {
  for (const url of [databaseUrl, otherDatabaseUrl]) {
    const name = new URL(url).pathname.slice(1)
    queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
  }
}

/** The cookies that an answer sets, as a Cookie header. */
function cookies(response: Response): string {
  return response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(';')[0])
    .join('; ')
}

/** Choose a person through the JSON route. */
async function choose(
  body: Record<string, unknown>,
  headers: Record<string, string> = {}
): Promise<Response> {
  return fetch(`${origin}/api/v1/auth/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, ...headers },
    body: JSON.stringify(body),
  })
}

/** Post the form of a page, as a browser without a script does. */
async function postForm(fields: Record<string, string>, cookie = ''): Promise<Response> {
  return fetch(`${origin}/api/v1/auth/demo`, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin, cookie },
    body: new URLSearchParams(fields),
  })
}

async function readSession(cookie: string): Promise<Session> {
  const response = await fetch(`${origin}/api/v1/session`, { headers: { cookie } })
  expect(response.status).toBe(200)
  return (await response.json()) as Session
}

beforeAll(async () => {
  dropDatabases()
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  flags = [
    '--config',
    join(directory, 'coforms.toml'),
    '--public-url',
    origin,
    '--database-url',
    databaseUrl,
    '--identity-provider',
    'demo',
    '--keycloak-url',
    'http://127.0.0.1:1',
  ]
  const init = coforms(['init', '--no-serve', '--admin-email', 'admin@demo.local', ...flags])
  expect(init.status, init.stderr).toBe(0)
  const seed = coforms(['seed', 'demo', ...flags])
  expect(seed.status, seed.stderr).toBe(0)
  service = await startCoforms(['serve', ...flags, '--demo-key', KEY], origin)
}, 120_000)

afterAll(async () => {
  await service?.stop()
  rmSync(directory, { recursive: true, force: true })
  dropDatabases()
})

test('#291 the page asks for the key, and a wrong key opens nothing', async () => {
  const first = await fetch(`${origin}/api/v1/auth/login?returnTo=/`, { redirect: 'manual' })
  expect(first.status).toBe(303)
  expect(first.headers.get('location')).toBe('/sign-in?returnTo=%2F')
  const asked = await fetch(`${origin}/api/v1/auth/options`)
  expect(await asked.json()).toMatchObject({ provider: 'demo', needsKey: true })

  const wrong = await postForm({ key: 'wrong', returnTo: '/' })
  expect(wrong.status).toBe(303)
  expect(wrong.headers.get('location')).toContain('problem=key')
  expect(wrong.headers.getSetCookie()).toEqual([])

  const refused = await choose({ principal: 'admin@demo.local', key: 'wrong' })
  expect(refused.status).toBe(403)
  expect(refused.headers.getSetCookie()).toEqual([])
  expect(service?.stderr()).not.toContain(KEY)
})

test('#291 a link with the key leads to the people, and one tap signs in', async () => {
  // The interface sends a first visit to `/?key=...` here as its return path.
  const returnTo = encodeURIComponent(`/?key=${KEY}&inbox=1`)
  const link = await fetch(`${origin}/api/v1/auth/login?returnTo=${returnTo}`, {
    redirect: 'manual',
  })
  expect(link.status).toBe(303)
  const next = link.headers.get('location') ?? ''
  expect(next).not.toContain(KEY)
  const proof = cookies(link)
  expect(proof).not.toBe('')
  expect(proof).not.toContain(KEY)

  const options = await fetch(`${origin}/api/v1/auth/options`, { headers: { cookie: proof } })
  const { people } = (await options.json()) as { people: { displayName: string }[] }
  expect(people.map((person) => person.displayName)).toContain('CoForms Administrator')

  const id = queryDatabase(
    databaseUrl,
    "select id from demo_people where email = 'admin@demo.local'"
  )[0]
  const chosen = await postForm({ principal: id, returnTo: '/?inbox=1' }, proof)
  expect(chosen.status).toBe(303)
  expect(chosen.headers.get('location')).toBe('/?inbox=1')
  const session = await readSession(cookies(chosen))
  expect(session.principal.id).toBe(id)
  expect(session.demo).toBe(true)
  expect(session.people?.length).toBeGreaterThan(1)
  expect(session.people).toContainEqual({
    id,
    displayName: 'CoForms Administrator',
    title: 'Administrator',
  })
})

test('#291 a person acts, switches and acts as the next one; the old session ends', async () => {
  // Two people of the seed: the one who has a draft and one with a task.
  const [starter] = queryDatabase(
    databaseUrl,
    'select starter from instances where not submitted and not done limit 1'
  )
  const [assignee] = queryDatabase(
    databaseUrl,
    `select assignees->0->'members'->>0 from tasks
     where state = 'available' and jsonb_array_length(assignees->0->'members') > 0 limit 1`
  )
  const opened = await choose({ principal: starter, key: KEY })
  expect(opened.status).toBe(200)
  const cookie = cookies(opened)
  const session = (await opened.json()) as Session
  expect(session.principal.id).toBe(starter)
  const started = await fetch(`${origin}/api/v1/inbox?tab=started`, { headers: { cookie } })
  expect(((await started.json()) as unknown[]).length).toBeGreaterThan(0)

  // A switch is a write: another site and a missing token are refused.
  const foreign = await choose({ principal: assignee }, { cookie, origin: 'https://evil.example' })
  expect(foreign.status).toBe(403)
  const noToken = await choose({ principal: assignee }, { cookie })
  expect(noToken.status).toBe(403)
  expect((await readSession(cookie)).principal.id).toBe(starter)

  const switched = await choose(
    { principal: assignee },
    { cookie, 'x-csrf-token': session.csrfToken }
  )
  expect(switched.status).toBe(200)
  const after = cookies(switched)
  const next = (await switched.json()) as Session
  expect(next.principal.id).toBe(assignee)
  expect((await fetch(`${origin}/api/v1/session`, { headers: { cookie } })).status).toBe(401)

  // The new person claims a task as themselves.
  const available = (await (
    await fetch(`${origin}/api/v1/inbox?tab=available`, { headers: { cookie: after } })
  ).json()) as { instanceId: string }[]
  const instanceId = available[0].instanceId
  const instance = (await (
    await fetch(`${origin}/api/v1/instances/${instanceId}`, { headers: { cookie: after } })
  ).json()) as { version: number }
  const claimed = await fetch(`${origin}/api/v1/operations`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': next.csrfToken,
      cookie: after,
    },
    body: JSON.stringify({
      id: crypto.randomUUID(),
      type: 'step.claimed@1',
      at: Date.now(),
      actor: assignee,
      payload: { instanceId, expectedVersion: instance.version },
    }),
  })
  expect(claimed.status, await claimed.clone().text()).toBe(201)
  expect(((await claimed.json()) as { actor: string }).actor).toBe(assignee)

  const out = await fetch(`${origin}/api/v1/auth/logout`, {
    method: 'POST',
    headers: { cookie: after, 'x-csrf-token': next.csrfToken },
  })
  expect(out.status).toBe(204)
  expect((await fetch(`${origin}/api/v1/session`, { headers: { cookie: after } })).status).toBe(401)
})

test('#291 the log names every demo person, and a synchronization changes nothing', () => {
  const [people] = queryDatabase(databaseUrl, 'select count(*) from demo_people')
  const [principals] = queryDatabase(
    databaseUrl,
    'select count(*) from principals p join demo_people d on d.id = p.id and d.email = p.email'
  )
  expect(principals).toBe(people)
  const events = () => queryDatabase(databaseUrl, 'select count(*) from events')[0]
  const before = events()
  const sync = coforms(['admin', 'sync', '--json', ...flags])
  expect(sync.status, sync.stderr).toBe(0)
  expect(JSON.parse(sync.stdout)).toMatchObject({ deprovisioned: [], provisioned: [] })
  expect(events()).toBe(before)
})

test('#291 the CLI signs in with --as and doctor needs no Keycloak', () => {
  const login = coforms([
    'login',
    '--server',
    origin,
    '--as',
    'coforms administrator',
    '--demo-key',
    KEY,
  ])
  expect(login.status, login.stderr).toBe(0)
  expect(login.stdout).toContain('CoForms Administrator')
  const list = coforms(['task', 'list', '--server', origin, '--json'])
  expect(list.status, list.stderr).toBe(0)
  const device = coforms(['login', '--server', origin])
  expect(device.status).toBe(1)
  expect(device.stderr).toContain('--as')
  const doctor = coforms(['doctor', ...flags])
  expect(doctor.status, doctor.stdout).toBe(0)
  expect(doctor.stdout).toContain('demo directory')
})

test('#291 a store never changes its provider', async () => {
  const swapped = flags.map((flag) => (flag === 'demo' ? 'keycloak' : flag))
  for (const command of [['serve'], ['worker'], ['admin', 'sync'], ['seed', 'demo']]) {
    const refused = coforms([...command, ...swapped])
    expect(refused.status, command.join(' ')).toBe(1)
    expect(refused.stderr).toContain('belongs to a demo')
  }

  queryDatabase(
    testDatabaseUrl(),
    `create database "${new URL(otherDatabaseUrl).pathname.slice(1)}"`
  )
  const pool = createPool(otherDatabaseUrl)
  try {
    await runMigrations(pool)
    // A store from before the record of the provider holds a person already.
    await pool.query("insert into principals (id, display_name, groups) values ('kc-1', 'K', '[]')")
    const other = flags.map((flag) => (flag === databaseUrl ? otherDatabaseUrl : flag))
    const refused = coforms(['serve', ...other])
    expect(refused.status).toBe(1)
    expect(refused.stderr).toContain('Keycloak installation')

    const app = createApp({ ...defaultConfig, databaseUrl: otherDatabaseUrl }, pool)
    const demo = await app.request('/api/v1/auth/demo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"principal":"kc-1"}',
    })
    expect(demo.status).toBe(404)
  } finally {
    await pool.end()
  }
})
