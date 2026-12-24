import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FlowDefinition } from '../engine/definition.js'
import type { FlowBoard, SubmissionList } from '../interface/client/client.js'
import { createUser, json, keycloakAdminToken, passwordToken } from './auth.js'
import { databaseUrlForRun, freePort, type TestConfig, testConfig } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// Issue #292, VT-7, VT-4, I4, I8, DX-3: the submission list and the flow board
// against the real stack. Three submissions of one flow stand at different
// steps. Each person reads the ones the engine lets them read and no count of
// any other, a draft exists for its starter alone, a rebuild answers the same,
// and `coforms instance list` prints what the API answers. No browser.

const RUN = randomUUID().slice(0, 8)
const ADMIN = { email: `board-admin-${RUN}@test.local`, password: `board-admin-${RUN}` }
const PASSWORD = `board-person-${RUN}`
const SLUG = `board-${RUN}`
const REPO = join(import.meta.dirname, '..')
const PEOPLE = ['sam', 'okafor', 'ana', 'priya', 'mallory'] as const
type Person = (typeof PEOPLE)[number]

type Setup = {
  readonly config: TestConfig
  readonly dir: string
  readonly configPath: string
  readonly publicUrl: string
  readonly service: CoformsProcess
  readonly ids: Readonly<Record<Person, string>>
  readonly admin: string
}

let setup: Setup | undefined
let setupError: unknown
/** The submissions by where they stand: a draft, one at the advisor, one overdue at the registrar, one done. */
const at: Record<'draft' | 'advisor' | 'registrar' | 'done', string> = {
  draft: '',
  advisor: '',
  registrar: '',
  done: '',
}

beforeAll(async () => {
  try {
    const config = testConfig()
    const dir = mkdtempSync(join(tmpdir(), 'coforms-board-'))
    const configPath = join(dir, 'coforms.toml')
    const publicUrl = `http://127.0.0.1:${await freePort()}`
    const service = await startCoforms(
      [
        'init',
        ...['--config', configPath],
        ...['--database-url', databaseUrlForRun(config.databaseUrl)],
        ...['--public-url', publicUrl],
        ...['--admin-email', ADMIN.email, '--admin-password', ADMIN.password],
        ...['--keycloak-url', config.keycloakUrl, '--keycloak-realm', config.realm],
        ...['--keycloak-admin-user', config.keycloakAdmin],
        ...['--keycloak-admin-password', config.keycloakAdminPassword],
        '--no-open',
      ],
      publicUrl
    )
    const directory = await keycloakAdminToken(config)
    const ids = {} as Record<Person, string>
    for (const name of PEOPLE) {
      ids[name] = await createUser(config, directory, {
        username: emailOf(name),
        email: emailOf(name),
        firstName: name.charAt(0).toUpperCase() + name.slice(1),
        lastName: 'Board',
        password: PASSWORD,
      })
    }
    const admin = await passwordToken(config, ADMIN.email, ADMIN.password)
    setup = { config, dir, configPath, publicUrl, service, ids, admin }
    await publishFlow(ids)
    await sendThree()
  } catch (error) {
    setupError = error
  }
}, 300_000)

afterAll(async () => {
  await setup?.service.stop()
  if (setup !== undefined) rmSync(setup.dir, { recursive: true, force: true })
})

function requireSetup(): Setup {
  if (setup === undefined || setupError !== undefined) {
    throw setupError ?? new Error('integration: the setup did not run')
  }
  return setup
}

function emailOf(name: Person): string {
  return `${name}-${RUN}@board.test`
}

async function tokenOf(name: Person): Promise<string> {
  return passwordToken(requireSetup().config, emailOf(name), PASSWORD)
}

async function call(token: string, path: string, body?: unknown, method = 'POST') {
  return fetch(`${requireSetup().publicUrl}${path}`, {
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { method, body: JSON.stringify(body) }),
  })
}

async function send(token: string, type: string, payload: Record<string, unknown>): Promise<void> {
  const body = { id: randomUUID(), type, at: Date.now(), payload }
  await json(await call(token, '/api/v1/operations', body), type)
}

async function listOf(token: string, query = ''): Promise<SubmissionList> {
  return json(await call(token, `/api/v1/instances${query}`), `GET /api/v1/instances${query}`)
}

/** Two steps after the form; the registrar has a deadline of one minute. */
async function publishFlow(ids: Readonly<Record<Person, string>>): Promise<void> {
  const { admin } = requireSetup()
  const definition: FlowDefinition = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [{ key: 'why', control: 'text', label: 'Why', required: true }],
        editable: ['why'],
      },
      { key: 'advisor', targets: [{ user: ids.okafor }], outcomes: ['approve'] },
      { key: 'registrar', targets: [{ user: ids.ana }], outcomes: ['approve'], deadlineMinutes: 1 },
    ],
  }
  await json(await call(admin, '/api/v1/flows', { slug: SLUG, title: 'Board proof' }), 'create')
  const path = `/api/v1/flows/${SLUG}`
  await json(await call(admin, `${path}/draft`, { version: 1, definition }, 'PUT'), 'draft')
  await json(await call(admin, `${path}/publish`, { version: 1 }), 'publish')
  const grants: readonly [Person, string, string][] = [
    ['sam', 'instance.start', `flow:${SLUG}`],
    ['okafor', 'step.outcome:approve', `flow:${SLUG}/step:advisor`],
    ['ana', 'step.outcome:approve', `flow:${SLUG}/step:registrar`],
    ['priya', 'instance.read', `flow:${SLUG}`],
  ]
  for (const [person, scope, resource] of grants) {
    await send(admin, 'config.grant.changed@1', {
      principal: ids[person],
      scopes: [scope],
      resource,
      change: 'added',
    })
  }
}

/** Sam writes four and sends three; Okafor passes two on and Ana finishes one. */
async function sendThree(): Promise<void> {
  const [sam, okafor, ana] = [await tokenOf('sam'), await tokenOf('okafor'), await tokenOf('ana')]
  for (const place of ['draft', 'advisor', 'registrar', 'done'] as const) {
    const instanceId = randomUUID()
    at[place] = instanceId
    const values = { why: `private ${place}` }
    await send(sam, 'instance.started@1', { flow: SLUG, instanceId, values })
    if (place === 'draft') continue
    await send(sam, 'instance.submitted@1', { instanceId, values, version: 0 })
    if (place === 'advisor') continue
    await finish(okafor, instanceId, 1)
    if (place === 'done') await finish(ana, instanceId, 3)
  }
}

async function finish(token: string, instanceId: string, version: number): Promise<void> {
  await send(token, 'step.claimed@1', { instanceId, expectedVersion: version })
  await send(token, 'step.completed@1', {
    instanceId,
    outcome: 'approve',
    values: {},
    version: version + 1,
  })
}

const idsOf = (list: SubmissionList): readonly string[] => list.items.map((item) => item.id).sort()
const sorted = (...ids: readonly string[]): readonly string[] => [...ids].sort()

test('#292 I8 each person reads the submissions they may open, and no count of another', async () => {
  const [sam, okafor, ana] = [await tokenOf('sam'), await tokenOf('okafor'), await tokenOf('ana')]
  const [priya, mallory] = [await tokenOf('priya'), await tokenOf('mallory')]
  const sent = sorted(at.advisor, at.registrar, at.done)
  expect(idsOf(await listOf(sam))).toEqual(sent)
  expect(idsOf(await listOf(okafor)), 'an advisor was assigned to all three').toEqual(sent)
  expect(idsOf(await listOf(ana)), 'the registrar never met the first').toEqual(
    sorted(at.registrar, at.done)
  )
  expect(idsOf(await listOf(priya))).toEqual(sent)
  const none = await listOf(mallory)
  expect(none).toMatchObject({ items: [], total: 0, counts: { all: 0, waiting: 0, done: 0 } })
  expect((await listOf(ana)).counts).toMatchObject({ all: 2, waiting: 1, done: 1, draft: 0 })
  // Every row opens for the person who sees it, and the rest do not.
  for (const id of sent) {
    const own = await call(ana, `/api/v1/instances/${id}`)
    expect(own.status).toBe(id === at.advisor ? 403 : 200)
  }
})

test('#292 VT-4 a draft exists for its starter alone, and a row holds no answer but its subject', async () => {
  const [sam, priya, admin] = [await tokenOf('sam'), await tokenOf('priya'), requireSetup().admin]
  expect(idsOf(await listOf(sam, '?state=draft'))).toEqual([at.draft])
  expect((await listOf(sam)).counts.draft).toBe(1)
  for (const reader of [priya, admin]) {
    const drafts = await listOf(reader, '?state=draft')
    expect(drafts.items).toEqual([])
    expect(drafts.counts.draft).toBe(0)
    expect((await listOf(reader, `?q=${at.draft}`)).total).toBe(0)
  }
  // The subject is the one place for an answer (ADR 0026).
  const rows = (await listOf(sam)).items.map(({ subject, ...row }) => ({ subject, row }))
  expect(rows.every(({ subject }) => subject !== '')).toBe(true)
  expect(JSON.stringify(rows.map(({ row }) => row))).not.toContain('private')
})

test('#292 VT-7 a row says the step, who it waits on and since when, and the filters agree', async () => {
  const priya = await tokenOf('priya')
  const { ids } = requireSetup()
  const list = await listOf(priya)
  expect(list.items.find((item) => item.id === at.advisor)).toMatchObject({
    flowSlug: SLUG,
    flowTitle: 'Board proof',
    version: 1,
    starter: { id: ids.sam, displayName: 'Sam Board' },
    state: 'waiting',
    currentStep: 'advisor',
    stepIndex: 2,
    stepCount: 3,
    steps: [
      { key: 'request', state: 'completed' },
      { key: 'advisor', state: 'unopened' },
      { key: 'registrar', state: 'not-reached' },
    ],
    assignees: [{ id: ids.okafor, displayName: 'Okafor Board' }],
    overdue: false,
  })
  const registrar = list.items.find((item) => item.id === at.registrar)
  expect((registrar?.dueAt ?? 0) - (registrar?.stepSince ?? 0)).toBe(60_000)
  const only = async (query: string) => idsOf(await listOf(priya, query))
  expect(await only('?step=registrar')).toEqual([at.registrar])
  expect(await only('?state=done')).toEqual([at.done])
  expect(await only(`?flow=${SLUG}&state=waiting`)).toEqual(sorted(at.advisor, at.registrar))
  expect(await only('?flow=another')).toEqual([])
  expect(await only('?q=sam')).toHaveLength(3)
  expect(await only(`?q=No. ${at.done.slice(0, 6)}`)).toContain(at.done)
  expect(await only('?holder=me')).toEqual([])
  expect((await call(priya, '/api/v1/instances?state=nonsense')).status).toBe(400)
  expect((await call(priya, '/api/v1/instances?cursor=nonsense')).status).toBe(400)
  // The pages walk every row once.
  const walked: string[] = []
  let cursor: string | undefined
  do {
    const page = await listOf(priya, `?limit=1${cursor === undefined ? '' : `&cursor=${cursor}`}`)
    walked.push(...page.items.map((item) => item.id))
    cursor = page.nextCursor
  } while (cursor !== undefined)
  expect(walked).toHaveLength(3)
  expect(sorted(...walked)).toEqual(sorted(at.advisor, at.registrar, at.done))
})

test('#292 VT-7 the board counts each step over what the reader may read, and a rebuild agrees', async () => {
  const path = `/api/v1/flows/${SLUG}/board`
  const board = async (token: string): Promise<FlowBoard> => json(await call(token, path), path)
  const priya = await tokenOf('priya')
  const whole = await board(priya)
  expect(whole.steps.map((step) => [step.key, step.form, step.waiting, step.passes])).toEqual([
    ['request', true, 0, 0],
    ['advisor', false, 1, 2],
    ['registrar', false, 1, 1],
  ])
  expect(whole.totals).toMatchObject({ waiting: 2, done: 1, doneThisWeek: 1 })
  expect(whole.totals.medianMs).toBeGreaterThan(0)
  const ana = await board(await tokenOf('ana'))
  expect(ana.steps.map((step) => step.waiting)).toEqual([0, 0, 1])
  const refused = await call(await tokenOf('mallory'), path)
  expect(refused.status, 'a stranger reads no board').toBe(403)
  expect((await call(priya, '/api/v1/flows/nothing-here/board')).status).toBe(404)

  const before = await listOf(priya, '?state=waiting')
  const rebuilt = coforms(['admin', 'rebuild', '--config', requireSetup().configPath])
  expect(rebuilt.status, rebuilt.stderr).toBe(0)
  expect(await listOf(priya, '?state=waiting')).toEqual(before)
  expect((await board(priya)).steps.map((step) => step.waiting)).toEqual([0, 1, 1])
}, 180_000)

test('#292 DX-3 coforms instance list prints what the API answers', () => {
  const { publicUrl } = requireSetup()
  const server = ['--server', publicUrl]
  const signed = coforms([
    ...['login', ...server, '--username', emailOf('ana'), '--password', PASSWORD, '--json'],
  ])
  expect(signed.status, signed.stdout + signed.stderr).toBe(0)
  const listed = coforms(['instance', 'list', '--flow', SLUG, ...server, '--json'])
  expect(listed.status, listed.stdout + listed.stderr).toBe(0)
  const { instances } = JSON.parse(listed.stdout) as { instances: readonly { id: string }[] }
  expect(sorted(...instances.map((item) => item.id))).toEqual(sorted(at.registrar, at.done))
  const text = coforms(['instance', 'list', '--step', 'registrar', ...server])
  expect(text.stdout).toMatch(
    new RegExp(
      `^${at.registrar} {2}REQ-\\d+ {2}${SLUG} {2}Sam Board {2}registrar \\(3/3\\) {2}for Ana Board`
    )
  )
  const both = coforms(['instance', 'list', '--overdue', '--state', 'done', ...server])
  expect(both.status).toBe(1)
})

/** Run the CLI with a credential file of its own. */
function coforms(args: readonly string[]) {
  return spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args],
    {
      cwd: REPO,
      encoding: 'utf8',
      env: { ...process.env, COFORMS_CREDENTIALS: join(requireSetup().dir, 'credentials.json') },
    }
  )
}
