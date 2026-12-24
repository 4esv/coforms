import { type ChildProcess, spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { json, passwordToken, readSession } from './auth.js'
import {
  databaseUrlForRun,
  freePort,
  queryDatabase,
  type TestConfig,
  testConfig,
} from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// Issue #293, S17, AS-7, ADR 0017, I1, I4, I5, I10, SE-3, ID-5: a committee
// decides on the real stack. Three people see the task in their inbox and
// record a decision each, also at the same moment: every decision lands and
// exactly one completes the step. A rejection moves the instance at once, a
// person takes a decision back, a reminder reaches only those who have not
// decided, and a member who leaves no longer holds the step up. A rebuild
// from the log gives the same rows.

const RUN = randomUUID().slice(0, 8)
const ADMIN_EMAIL = `committee-admin-${RUN}@test.local`
const ADMIN_PASSWORD = 'committee-admin-password'
const ENTRY = join(import.meta.dirname, '..', 'cli', 'main.ts')
const ALL = `committee-all-${RUN}`
const TWO = `committee-two-${RUN}`

type Person = { readonly id: string; readonly token: string }

type Step = {
  readonly key: string
  readonly state: string
  readonly required?: number
  readonly decisions?: readonly { readonly actor: string; readonly outcome: string }[]
  readonly pending?: readonly string[]
  readonly queue?: string
}

type View = {
  readonly version: number
  readonly canDecide: boolean
  readonly status: { readonly currentStep?: string; readonly state: string }
  readonly tracker: readonly Step[]
  readonly names?: Readonly<Record<string, string>>
}

type LogEvent = {
  readonly seq: number
  readonly type: string
  readonly actor?: string
  readonly payload: Record<string, unknown>
}

type Setup = {
  readonly config: TestConfig
  readonly dir: string
  readonly configPath: string
  readonly databaseUrl: string
  readonly publicUrl: string
  readonly admin: Person
  readonly service: CoformsProcess
  readonly starter: Person
  readonly members: readonly [Person, Person, Person]
}

let setup: Setup | undefined
let setupError: unknown

beforeAll(async () => {
  try {
    const config = testConfig()
    const dir = mkdtempSync(join(tmpdir(), 'coforms-committee-'))
    const databaseUrl = databaseUrlForRun(config.databaseUrl)
    const publicUrl = `http://127.0.0.1:${await freePort()}`
    const configPath = join(dir, 'coforms.toml')
    const service = await startCoforms(
      [
        ...['init', '--config', configPath, '--database-url', databaseUrl],
        ...['--public-url', publicUrl, '--no-open'],
        ...['--admin-email', ADMIN_EMAIL, '--admin-password', ADMIN_PASSWORD],
        ...['--keycloak-url', config.keycloakUrl, '--keycloak-realm', config.realm],
        ...['--keycloak-admin-user', config.keycloakAdmin],
        ...['--keycloak-admin-password', config.keycloakAdminPassword],
        ...['--smtp-url', config.smtpUrl, '--mail-from', config.mailFrom],
      ],
      publicUrl
    )
    const token = await passwordToken(config, ADMIN_EMAIL, ADMIN_PASSWORD)
    const admin = { id: (await readSession(publicUrl, token)).principal.id, token }
    const base = { config, publicUrl, admin }
    const starter = await person(base, 'starter')
    const members = [
      await person(base, 'lee'),
      await person(base, 'ana'),
      await person(base, 'jordan'),
    ] as const
    setup = { config, dir, configPath, databaseUrl, publicUrl, admin, service, starter, members }
    for (const [slug, completion] of [
      [ALL, 'all'],
      [TWO, { count: 2 }],
    ] as const) {
      await publishFlow(slug, completion, members)
    }
  } catch (error) {
    setupError = error
  }
}, 180_000)

afterAll(async () => {
  await setup?.service.stop()
  if (setup !== undefined) rmSync(setup.dir, { recursive: true, force: true })
})

function requireSetup(): Setup {
  if (setup === undefined) throw setupError ?? new Error('integration: the setup did not run')
  return setup
}

/** Create one user through the API and sign them in with the one-time password. */
async function person(
  base: Pick<Setup, 'config' | 'publicUrl' | 'admin'>,
  name: string
): Promise<Person> {
  const email = `${name}-${RUN}@test.local`
  const response = await fetch(`${base.publicUrl}/api/v1/admin/users`, {
    method: 'POST',
    headers: { authorization: `Bearer ${base.admin.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ email, displayName: `${name} Person`, sendInvite: false }),
  })
  const created = await json<{ id: string; temporaryPassword: string }>(
    response,
    `creating ${name}`
  )
  const token = await passwordToken(base.config, email, created.temporaryPassword)
  await readSession(base.publicUrl, token)
  return { id: created.id, token }
}

function call(who: Person, path: string, method = 'GET', body?: unknown): Promise<Response> {
  return fetch(`${requireSetup().publicUrl}${path}`, {
    method,
    headers: { authorization: `Bearer ${who.token}`, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

function post(
  who: Person,
  type: string,
  payload: Record<string, unknown>,
  id: string = randomUUID()
) {
  return call(who, '/api/v1/operations', 'POST', {
    id,
    type,
    at: Date.now(),
    actor: who.id,
    payload,
  })
}

async function appended(response: Response): Promise<LogEvent> {
  const text = await response.text()
  expect(response.status, text).toBe(201)
  return JSON.parse(text) as LogEvent
}

async function publishFlow(
  slug: string,
  completion: unknown,
  members: readonly Person[]
): Promise<void> {
  const { admin, starter } = requireSetup()
  const targets = members.map((member) => ({ user: member.id }))
  const definition = {
    schemaVersion: 2,
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }] },
      {
        key: 'committee',
        targets,
        outcomes: ['approve', 'reject'],
        completion,
        reminderMinutes: 60,
      },
      { key: 'record', targets, outcomes: ['file'] },
    ],
  }
  await json(await call(admin, '/api/v1/flows', 'POST', { slug, title: slug }), 'creating')
  const draft = `/api/v1/flows/${slug}/draft`
  await json(await call(admin, draft, 'PUT', { version: 1, definition }), 'saving')
  await json(
    await call(admin, `/api/v1/flows/${slug}/publish`, 'POST', { version: 1 }),
    'publishing'
  )
  const grant = (principal: string, scopes: readonly string[], resource = `flow:${slug}`) =>
    post(admin, 'config.grant.changed@1', { principal, scopes, resource }).then(appended)
  await grant(starter.id, ['instance.start'])
  await grant(admin.id, ['task.reassign', 'instance.read'])
  for (const member of members) {
    await grant(member.id, ['step.outcome:approve', 'step.outcome:reject', 'step.outcome:file'])
  }
}

/** Start and submit one request, so the committee has it. */
async function submit(slug: string): Promise<string> {
  const { starter } = requireSetup()
  const instanceId = randomUUID()
  await appended(await post(starter, 'instance.started@1', { flow: slug, instanceId, values: {} }))
  await appended(
    await post(starter, 'instance.submitted@1', { instanceId, version: 0, values: {} })
  )
  return instanceId
}

async function read(who: Person, instanceId: string): Promise<View> {
  return json<View>(await call(who, `/api/v1/instances/${instanceId}`), 'reading')
}

async function committee(instanceId: string): Promise<Step> {
  const step = (await read(requireSetup().admin, instanceId)).tracker[1]
  if (step === undefined) throw new Error('no committee step')
  return step
}

async function decide(who: Person, instanceId: string, outcome = 'approve', id?: string) {
  const { version } = await read(who, instanceId)
  return post(who, 'step.decided@1', { instanceId, version, outcome }, id)
}

async function inbox(who: Person, tab: string, instanceId: string) {
  const items = await json<
    readonly { instanceId: string; required?: number; approvals?: number }[]
  >(await call(who, `/api/v1/inbox?tab=${tab}`), 'inbox')
  return items.find((item) => item.instanceId === instanceId)
}

async function events(instanceId: string): Promise<readonly LogEvent[]> {
  const { admin } = requireSetup()
  return json(await call(admin, `/api/v1/log?instance=${instanceId}`), 'log')
}

async function countOf(instanceId: string, type: string): Promise<number> {
  return (await events(instanceId)).filter((event) => event.type === type).length
}

/** The rows the projections hold for the tasks and the instances, as text. */
function rows(): readonly string[] {
  const { databaseUrl } = requireSetup()
  return queryDatabase(
    databaseUrl,
    `select t.*, i.status, i.holder, i.version, i.queue, i.current_step
     from tasks t join instances i on i.id = t.instance_id order by t.id`
  )
}

test('#293 S17 three people approve one after the other, and the last one completes the step', async () => {
  const { members, starter } = requireSetup()
  const [lee, ana, jordan] = members
  const instanceId = await submit(ALL)
  for (const member of members) {
    expect(await inbox(member, 'my', instanceId)).toMatchObject({ required: 3, approvals: 0 })
    expect(await inbox(member, 'available', instanceId)).toBeUndefined()
  }
  expect((await read(lee, instanceId)).canDecide).toBe(true)
  expect((await read(starter, instanceId)).canDecide).toBe(false)
  // Nobody claims a step that waits for several people.
  const { version } = await read(lee, instanceId)
  const claimed = await post(lee, 'step.claimed@1', { instanceId, expectedVersion: version })
  expect(claimed.status).toBe(409)

  expect((await appended(await decide(lee, instanceId))).type).toBe('step.decided@1')
  expect(await inbox(lee, 'my', instanceId)).toBeUndefined()
  expect(await inbox(ana, 'my', instanceId)).toMatchObject({ approvals: 1 })
  const view = await read(ana, instanceId)
  expect(view.tracker[1]).toMatchObject({ state: 'opened', required: 3 })
  expect(view.tracker[1]?.pending).toEqual([ana.id, jordan.id])
  expect(view.names?.[lee.id]).toBe('lee Person')

  expect((await appended(await decide(ana, instanceId))).type).toBe('step.decided@1')
  expect((await decide(ana, instanceId)).status).toBe(409)
  expect((await decide(starter, instanceId)).status).toBe(403)
  const last = await appended(await decide(jordan, instanceId))
  expect(last).toMatchObject({ type: 'step.completed@1', payload: { currentStep: 'record' } })
  // The next step takes one person, so it is in the pool.
  expect(await inbox(lee, 'available', instanceId)).toBeDefined()
})

test('#293 S17 one rejection moves the instance at once', async () => {
  const [lee, ana, jordan] = requireSetup().members
  const instanceId = await submit(ALL)
  await appended(await decide(lee, instanceId))
  const event = await appended(await decide(ana, instanceId, 'reject'))
  expect(event).toMatchObject({ type: 'step.completed@1', payload: { outcome: 'reject' } })
  expect((await read(jordan, instanceId)).status.currentStep).toBe('record')
  expect(await inbox(jordan, 'my', instanceId)).toBeUndefined()
})

test('#293 I5 I1 decisions at the same moment all land, and exactly one completes the step', async () => {
  const { members } = requireSetup()
  const runs = await Promise.all(Array.from({ length: 8 }, () => submit(ALL)))
  await Promise.all(
    runs.map(async (instanceId) => {
      const { version } = await read(members[0], instanceId)
      // Everyone decides on the same view, and each request goes out twice.
      const answers = await Promise.all(
        members.flatMap((member) => {
          const id = randomUUID()
          const send = () =>
            post(member, 'step.decided@1', { instanceId, version, outcome: 'approve' }, id)
          return [send(), send()]
        })
      )
      for (const answer of answers) await appended(answer)
      expect(await countOf(instanceId, 'step.decided@1')).toBe(2)
      expect(await countOf(instanceId, 'step.completed@1')).toBe(1)
      expect(await committee(instanceId)).toMatchObject({ state: 'completed', pending: [] })
    })
  )
})

test('#293 I5 of two claims at the same moment one lands', async () => {
  const { members } = requireSetup()
  const instanceId = await submit(TWO)
  for (const member of members.slice(0, 2)) await appended(await decide(member, instanceId))
  const { version } = await read(members[0], instanceId)
  const answers = await Promise.all(
    members.map((member) =>
      post(member, 'step.claimed@1', { instanceId, expectedVersion: version })
    )
  )
  expect(answers.map((answer) => answer.status).sort()).toEqual([201, 409, 409])
  expect(await countOf(instanceId, 'step.claimed@1')).toBe(1)
})

test('#293 WF-5 a person takes their decision back while the step is open', async () => {
  const [lee, ana, jordan] = requireSetup().members
  const instanceId = await submit(ALL)
  const first = await appended(await decide(lee, instanceId))
  await appended(await decide(ana, instanceId))
  const undo = async (who: Person, eventId: number) => {
    const { version } = await read(who, instanceId)
    return post(who, 'event.undone@1', { instanceId, eventId, version, reason: 'read it again' })
  }
  expect((await undo(jordan, first.seq)).status).toBe(403)
  const timers = `select count(*) from timers where instance_id = '${instanceId}' and cancelled_at is not null`
  await appended(await undo(lee, first.seq))
  expect(queryDatabase(requireSetup().databaseUrl, timers)).toEqual(['0'])
  expect(await inbox(lee, 'my', instanceId)).toMatchObject({ approvals: 1 })
  expect((await committee(instanceId)).pending).toEqual([lee.id, jordan.id])
  await appended(await decide(lee, instanceId))
  const closing = await appended(await decide(jordan, instanceId))
  expect(closing.type).toBe('step.completed@1')
  // The closing decision can be taken back too, and the others stay.
  await appended(await undo(jordan, closing.seq))
  expect(await committee(instanceId)).toMatchObject({ state: 'opened', pending: [jordan.id] })
  expect(await inbox(jordan, 'my', instanceId)).toMatchObject({ approvals: 2, required: 3 })
})

test('#293 SE-3 a reminder reaches only the people who have not decided', async () => {
  const { configPath, databaseUrl, members } = requireSetup()
  const [lee, ana, jordan] = members
  const instanceId = await submit(ALL)
  await appended(await decide(ana, instanceId))
  queryDatabase(databaseUrl, `update timers set fire_at = 1 where instance_id = '${instanceId}'`)
  const args = ['--experimental-strip-types', ENTRY, 'worker', '--config', configPath]
  const worker: ChildProcess = spawn(process.execPath, args, { stdio: 'ignore' })
  const sent = `select payload->>'to' from outbox
    where instance_id = '${instanceId}' and effect = 'send-reminder' and status = 'sent' order by id`
  try {
    let told: string[] = []
    for (let i = 0; i < 80 && told.length < 2; i += 1) {
      await delay(250)
      told = queryDatabase(databaseUrl, sent)
    }
    expect(told).toEqual([lee.id, jordan.id])
  } finally {
    worker.kill('SIGTERM')
    if (worker.exitCode === null) await once(worker, 'exit')
  }
  // A step with no deadline keeps reminding.
  const next = `select count(*) from timers
    where instance_id = '${instanceId}' and fired_at is null and cancelled_at is null`
  expect(queryDatabase(databaseUrl, next)).toEqual(['1'])
})

test('#293 ID-5 I10 a member who leaves does not hold the step up', async () => {
  const { admin, members } = requireSetup()
  const [lee, ana, jordan] = members
  const waiting = await submit(ALL)
  const met = await submit(ALL)
  for (const member of [lee, ana]) await appended(await decide(member, met))
  const leave = `/api/v1/admin/users/${jordan.id}/deprovision`
  await json(await call(admin, leave, 'POST', {}), 'deprovisioning')
  expect(await committee(waiting)).toMatchObject({ required: 2, pending: [lee.id, ana.id] })
  expect((await read(admin, met)).status.currentStep).toBe('record')
  const log = await events(met)
  expect(log.slice(-2).map((event) => event.type)).toEqual([
    'step.decider-removed@1',
    'step.completed@1',
  ])
  // A flow owner gives the seat to somebody else.
  const { version } = await read(admin, waiting)
  const seat = { instanceId: waiting, version, to: requireSetup().starter.id, from: ana.id }
  await appended(await post(admin, 'task.reassigned@1', { ...seat, reason: 'on leave' }))
  expect((await committee(waiting)).pending).toEqual([lee.id, requireSetup().starter.id])
})

test('#293 I4 a rebuild from the log gives the same rows', () => {
  const { configPath } = requireSetup()
  const before = rows()
  expect(before.length).toBeGreaterThan(10)
  const args = ['--experimental-strip-types', ENTRY, 'admin', 'rebuild', '--config', configPath]
  const rebuilt = spawnSync(process.execPath, args, { encoding: 'utf8' })
  expect(rebuilt.status, rebuilt.stderr).toBe(0)
  expect(rows()).toEqual(before)
})
