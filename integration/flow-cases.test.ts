import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { readCaseFile, readFlowFile } from '../cli/flowfile.js'
import { type Case, type CaseFile, readCases } from '../engine/caseFile.js'
import { runCases } from '../engine/cases.js'
import { compileRules } from '../engine/compile.js'
import type { FlowDefinition } from '../engine/definition.js'
import { groupCompletionOf } from '../engine/group.js'
import { loadSandbox } from '../engine/sandbox.js'
import { type Config, defaultConfig } from '../server/config.js'
import {
  appendOperation,
  createDatabaseIfMissing,
  createPool,
  runMigrations,
} from '../server/db.js'
import { useDirectoryPool } from '../server/directory.js'
import { createApp } from '../server/http.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// DX-1, S17, S18, ADR 0010: a case that holds in memory holds on a server.
// Each case of each example runs a second time, as requests to the real
// application by the people that the case file names. The end, the refusal,
// the skipped steps and the emails are then what the case expects.

const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'flow_cases')
const config: Config = {
  ...defaultConfig,
  databaseUrl,
  identity: { provider: 'demo', demoKey: '' },
}
const examples = join(import.meta.dirname, '..', 'examples')
let pool: ReturnType<typeof createPool>
let app: ReturnType<typeof createApp>

const drop = (): void => {
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

beforeAll(async () => {
  drop()
  await loadSandbox()
  await createDatabaseIfMissing(databaseUrl)
  pool = createPool(databaseUrl)
  await runMigrations(pool)
  useDirectoryPool(config, pool)
  app = createApp(config, pool)
})

afterAll(async () => {
  await pool?.end()
  drop()
})

type Answer = { readonly status: number; readonly body: Record<string, unknown> }
type Send = (method: string, path: string, body?: unknown) => Promise<Answer>

const operate = (type: string, payload: object) =>
  appendOperation(pool, { id: crypto.randomUUID(), type, at: 1, actor: 'setup', payload } as never)

/** The people, the teams and the groups of the file, under the names it gives them. */
async function settle(slug: string, file: CaseFile): Promise<void> {
  const names = new Set([
    ...Object.keys(file.people ?? {}),
    ...Object.values(file.people ?? {}).flatMap((one) => one.manager ?? []),
    ...Object.values({ ...file.teams, ...file.groups }).flat(),
  ])
  const insert = `insert into demo_people (id, email, display_name) values ($1, $1 || '@example.org', $1)
                  on conflict do nothing`
  for (const name of names) await pool.query(insert, [name])
  await pool.query('update demo_people set manager_id = null')
  for (const [name, { manager }] of Object.entries(file.people ?? {})) {
    await pool.query('update demo_people set manager_id = $2 where id = $1', [name, manager])
  }
  for (const [name, members] of Object.entries(file.groups ?? {})) {
    await pool.query('insert into demo_groups (id, name) values ($1, $1)', [name])
    for (const member of members) {
      await pool.query('insert into demo_memberships (group_id, person_id) values ($1, $2)', [
        name,
        member,
      ])
    }
  }
  for (const [team, members] of Object.entries(file.teams ?? {})) {
    await operate('config.team.changed@1', { team, change: 'created' })
    for (const member of members) {
      await operate('config.team.changed@1', { team, change: 'member-added', member })
    }
  }
  const scopes = [
    ...['flow.build', 'flow.edit', 'flow.read', 'instance.start', 'instance.read'],
    ...['approve', 'reject', 'send_back'].map((name) => `step.outcome:${name}`),
  ]
  for (const principal of names) {
    await operate('config.grant.changed@1', { principal, scopes, resource: `flow:${slug}` })
  }
}

const sessions = new Map<string, Send>()

async function as(name: string): Promise<Send> {
  const known = sessions.get(name)
  if (known !== undefined) return known
  const opened = await app.request('/api/v1/auth/demo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal: name }),
  })
  const { csrfToken } = (await opened.json()) as { csrfToken: string }
  const cookie = opened.headers.get('set-cookie')?.split(';')[0] ?? ''
  const send: Send = async (method, path, body) => {
    const response = await app.request(path, {
      method,
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: (await response.json()) as Answer['body'] }
  }
  sessions.set(name, send)
  return send
}

type View = {
  readonly version: number
  readonly status: { readonly state: string; readonly currentStep?: string }
  readonly tracker: readonly { readonly key: string; readonly state: string }[]
}

/** The submit and the actions of a case on the server, and what it answered last. */
async function live(slug: string, definition: FlowDefinition, file: CaseFile, one: Case) {
  const starter = one.starter ?? file.starter ?? ''
  const instanceId = crypto.randomUUID()
  const act = async (by: string, type: string, payload: object): Promise<Answer> =>
    (await as(by))('POST', '/api/v1/operations', {
      id: crypto.randomUUID(),
      type,
      at: Date.now(),
      payload: { instanceId, ...payload },
    })
  const view = async (by: string) =>
    (await (await as(by))('GET', `/api/v1/instances/${instanceId}`)).body as unknown as View
  const data = { ...file.data, ...one.data }
  let last = await act(starter, 'instance.started@1', { flow: slug, values: data })
  expect(last.status, JSON.stringify(last.body)).toBe(201)
  last = await act(starter, 'instance.submitted@1', { version: 0, values: data })
  for (const { by, outcome, data: values = {}, comment, to } of one.actions ?? []) {
    if (last.status !== 201) break
    const { version, status } = await view(by)
    const step = definition.steps.find((candidate) => candidate.key === status.currentStep)
    if (outcome === undefined) {
      last = await act(by, 'instance.submitted@1', { version, values })
      continue
    }
    if (groupCompletionOf(step) !== undefined) {
      last = await act(by, 'step.decided@1', { version, outcome, comment })
      continue
    }
    last = await act(by, 'step.claimed@1', { expectedVersion: version })
    if (last.status !== 201) break
    last =
      outcome === 'send_back'
        ? await act(by, 'step.sent-back@1', {
            version: version + 1,
            to: to ?? definition.steps[0]?.key,
            comment,
          })
        : await act(by, 'step.completed@1', { version: version + 1, outcome, values, comment })
  }
  const mail = await pool.query<{ operation: string; to: string; step: string | null }>(
    `select effect as operation, payload->>'to' as to, payload->>'step' as step from outbox
     where instance_id = $1 order by seq, id`,
    [instanceId]
  )
  return { last, view: await view(starter), mail: mail.rows }
}

test.each([
  ['time-off', 'time-off.flow.ts', 'time-off.cases.json'],
  ['travel', 'travel-request.flow.ts', 'travel-request.cases.ts'],
  ['event', 'event-proposal.flow.json', 'event-proposal.cases.json'],
])('DX-1 the cases of %s hold on a server too', async (slug, flowFile, caseFile) => {
  const definition = compileRules(await readFlowFile(flowFile, examples))
  const file = readCases(await readCaseFile(caseFile, examples))
  await settle(slug, file)
  const owner = await as(file.starter ?? '')
  const written = [
    await owner('POST', '/api/v1/flows', { slug }),
    await owner('PUT', `/api/v1/flows/${slug}/draft`, { version: 1, definition }),
    await owner('POST', `/api/v1/flows/${slug}/publish`, { version: 1 }),
  ]
  expect(written.map((answer) => answer.status)).toEqual([201, 200, 200])
  const results = runCases(definition, file)
  expect(results.filter((result) => !result.ok)).toEqual([])
  for (const one of file.cases) {
    const { last, view, mail } = await live(slug, definition, file, one)
    const { refused, at, done, emails, skipped } = one.expect
    const says = JSON.stringify(last.body)
    expect(last.status === 201, `${one.name}: ${says}`).toBe(refused === undefined)
    if (typeof refused === 'string') expect(says).toContain(refused)
    if (typeof refused === 'object') {
      const errors = last.body.errors as readonly { path: string; message: string }[]
      expect(Object.fromEntries(errors.map((e) => [e.path, e.message]))).toEqual(refused)
    }
    if (at !== undefined) expect(view.status.currentStep, one.name).toBe(at)
    if (done !== undefined) expect(view.status.state === 'done', one.name).toBe(done)
    if (skipped !== undefined && done === true) {
      const passed = view.tracker.filter((step) => step.state === 'skipped').map(({ key }) => key)
      expect(passed, one.name).toEqual(skipped)
    }
    // The clock of a server does not move for a case, so no reminder is due.
    if (emails !== undefined && one.after === undefined) {
      expect(mail, one.name).toHaveLength(emails.length)
      for (const email of emails) {
        expect(mail, one.name).toContainEqual(
          expect.objectContaining({
            ...(email.to === undefined ? {} : { to: email.to }),
            ...(email.step === undefined ? {} : { step: email.step }),
          })
        )
      }
    }
  }
})
