import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type {
  InstanceView,
  OwnAbsences,
  Session,
  TimelineEntry,
} from '../interface/client/client.js'
import type { Call } from '../mcp/api.js'
import { kitOf } from '../mcp/kit.js'
import { newOperationId } from '../server/ids.js'
import { type Demo, type DemoPerson, startDemo } from './demo.js'

// Issues #315, #316 and #318, S19, S21, AG-1 to AG-6, AS-8, I8: agents and
// stand-ins together, on a real server. Diane is away, Priya stands in for her,
// and each of them has an agent.

const REPO = join(import.meta.dirname, '..')
const FORM = 'place-open'
const OTHER = 'place-closed'
const DAY = 24 * 3_600_000
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY).toISOString().slice(0, 10)

let demo: Demo
let monica: DemoPerson
let diane: DemoPerson
let priya: DemoPerson
let eric: DemoPerson

type Agent = {
  readonly key: string
  readonly send: (method: string, path: string, body?: unknown) => Promise<Response>
  readonly get: <T>(path: string, status?: number) => Promise<T>
  // biome-ignore lint/suspicious/noExplicitAny: a test reads the data of any tool.
  readonly use: (tool: string, values?: Record<string, unknown>) => Promise<any>
}

async function done<T = Record<string, unknown>>(answer: Promise<Response>): Promise<T> {
  const given = await answer
  const text = await given.text()
  if (!given.ok) throw new Error(`${given.status} ${text}`)
  return (text === '' ? {} : JSON.parse(text)) as T
}

/** A key of a person that reads and prepares, with the tools of an assistant over it. */
async function agentOf(who: DemoPerson, name: string, flows: readonly string[]): Promise<Agent> {
  const may = ['read', 'prepare']
  const { key } = await done<{ key: string }>(
    who.send('POST', '/me/agents', { name, may, flows, expiresAt: Date.now() + 30 * DAY })
  )
  const request = (method: string, url: string, body?: unknown) =>
    fetch(`${demo.origin}${url}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  const call: Call = async (method, path, body) => {
    const response = await request(method, path, body)
    return { status: response.status, body: await response.json() }
  }
  const kit = kitOf(
    { call, clock: () => Date.now(), ids: newOperationId, origin: demo.origin },
    '1',
    '{}'
  )
  return {
    key,
    send: (method, path, body) => request(method, `/api/v1${path}`, body),
    get: async <T>(path: string, status = 200) => {
      const answer = await request('GET', `/api/v1${path}`)
      if (answer.status !== status) throw new Error(`${path}: ${answer.status}`)
      return (await answer.json()) as T
    },
    use: async (tool, values = {}) => {
      const result = await kit.callTool(tool, values)
      if (result.isError) throw new Error(result.content[0]?.text)
      return result.structuredContent
    },
  }
}

async function start(form: string, summary: string): Promise<string> {
  const instanceId = randomUUID()
  const values = { summary }
  await done(monica.post('instance.started@1', { flow: form, instanceId, values }))
  const { version } = await monica.get<InstanceView>(`/instances/${instanceId}`)
  await done(monica.post('instance.submitted@1', { instanceId, version, values }))
  return instanceId
}

const intent = (agent: Agent, type: string, payload: Record<string, unknown>): Promise<Response> =>
  agent.send('POST', '/operations', { id: randomUUID(), type, at: Date.now(), payload })

beforeAll(async () => {
  demo = await startDemo('agent_stand_in')
  ;[monica, diane, priya, eric] = (await Promise.all(
    ['Monica Alvarez', 'Diane Kaplan', 'Priya Natarajan', 'Eric Halvorsen'].map(demo.person)
  )) as [DemoPerson, DemoPerson, DemoPerson, DemoPerson]
  const fields = [{ control: 'text', key: 'summary', label: 'Summary' }]
  const outcomes = ['approve', 'reject', 'send_back']
  for (const slug of [FORM, OTHER]) {
    await done(eric.send('POST', '/flows', { slug, title: slug }))
    const { version } = await eric.get<{ version: number }>(`/flows/${slug}/draft`)
    const definition = {
      schemaVersion: 2,
      title: '{summary}',
      steps: [
        { key: 'request', targets: [{ starter: 'starter' }], fields },
        { key: 'review', label: 'Review', targets: [{ user: diane.id }], fields, outcomes },
      ],
    }
    await done(eric.send('PUT', `/flows/${slug}/draft`, { version, definition }))
    await done(eric.send('POST', `/flows/${slug}/publish`, { version }))
    for (const [who, resource, scopes] of [
      [monica, '', ['instance.start']],
      [diane, '/step:review', outcomes.map((outcome) => `step.outcome:${outcome}`)],
    ] as const) {
      const payload = { principal: who.id, scopes, resource: `flow:${slug}${resource}` }
      await done(eric.post('config.grant.changed@1', { change: 'added', ...payload }))
    }
  }
}, 180_000)

afterAll(() => demo?.stop())

test('AG-4 AG-6 AS-8 an agent of a stand-in finds the task, prepares it, and every record names all three', async () => {
  const id = await start(FORM, 'A new microscope')
  const closed = await start(OTHER, 'zebrasubject')
  const absence = { standIn: priya.id, until: day(3), note: 'okapinote' }
  const { id: open } = await done<{ id: string }>(
    diane.send('POST', '/me/absences', { ...absence, from: day(0), flows: [FORM] })
  )
  const other = await done<{ id: string }>(
    diane.send('POST', '/me/absences', { ...absence, from: day(0), flows: [OTHER] })
  )
  const helper = await agentOf(priya, 'Desk helper', [FORM])
  const away = await agentOf(diane, 'Home helper', ['*'])

  // It reads who stands in where Priya may, on the forms of its key, and changes nothing of it.
  const session = await helper.get<Session>('/session')
  expect(session.standsInFor?.map(({ person, flows }) => [person.displayName, flows])).toEqual([
    ['Diane Kaplan', [FORM]],
  ])
  expect(session.inbox).toBe(1)
  const held = await helper.get<OwnAbsences>('/me/absences')
  expect(held.standsInFor.map((one) => one.id)).toEqual([open])
  expect(JSON.stringify([session, held])).not.toContain(OTHER)
  expect((await helper.send('GET', '/me/absences/people?q=pri')).status).toBe(403)
  for (const agent of [helper, away]) {
    expect((await agent.send('POST', '/me/absences', absence)).status).toBe(403)
    expect((await agent.send('PATCH', `/me/absences/${open}`, { until: day(1) })).status).toBe(403)
    expect((await agent.send('DELETE', `/me/absences/${open}`)).status).toBe(403)
    expect((await agent.send('GET', '/admin/absences')).status).toBe(403)
    const ended = await intent(agent, 'config.absence.changed@1', {
      change: 'ended',
      absence: open,
    })
    expect(ended.status).toBe(403)
  }

  // The tools say in whose place, and nothing of the other form.
  expect((await helper.use('whoami')).standsInFor).toEqual(['Diane Kaplan'])
  const tasks = await helper.use('my_tasks')
  expect(tasks.requests).toHaveLength(1)
  const [{ request, waitsFor }] = tasks.requests
  expect(tasks.requests).toMatchObject([
    { inPlaceOf: 'Diane Kaplan', canChoose: [{ outcome: 'approve' }, {}, {}] },
  ])
  expect(waitsFor.away).toMatchObject([{ person: 'Diane Kaplan', standIn: 'Priya Natarajan' }])
  await helper.get(`/instances/${closed}`, 404)
  const proposal = { outcome: 'approve', comment: 'It is in the budget.' }
  const prepared = await helper.use('prepare_decision', {
    request,
    ...proposal,
    because: [{ answer: 'summary' }],
  })
  expect(prepared).toMatchObject({ preparedFor: 'Priya Natarajan', inPlaceOf: 'Diane Kaplan' })
  expect(await helper.use('read_request', { request })).toMatchObject({
    inPlaceOf: 'Diane Kaplan',
    writtenByPeople: { prepared: [{ for: 'Priya Natarajan', inPlaceOf: 'Diane Kaplan' }] },
  })

  // Priya decides with it.
  const view = await priya.get<InstanceView>(`/instances/${id}`)
  expect(view.prepared).toMatchObject([{ forPerson: priya.id, standsFor: diane.id }])
  expect(view.names).toMatchObject({ [diane.id]: 'Diane Kaplan', [priya.id]: 'Priya Natarajan' })
  const { version } = view
  await done(priya.post('step.claimed@1', { instanceId: id, expectedVersion: version }))
  await done(
    priya.post('step.completed@1', {
      instanceId: id,
      version: version + 1,
      ...proposal,
      values: {},
      prepared: { id: view.prepared?.[0]?.id },
    })
  )
  const decided = {
    actor: priya.id,
    standsFor: diane.id,
    prepared: { changed: false, agent: { name: 'Desk helper' } },
  }
  const entries = await priya.get<TimelineEntry[]>(`/instances/${id}/timeline`)
  expect(entries.find(({ type }) => type === 'step.completed@1')).toMatchObject(decided)
  expect(entries.find(({ type }) => type === 'task.prepared@1')).toMatchObject({
    actor: priya.id,
    standsFor: diane.id,
    agent: { name: 'Desk helper' },
  })
  // The one who asked reads who decided for whom, and that an agent had prepared it.
  const pdf = await monica.read(`/instances/${id}/pdf`)
  const text = await pdfText(new Uint8Array(await pdf.arrayBuffer()))
  expect(text).toContain('Priya Natarajan for Diane Kaplan')
  expect(text).toContain('Prepared by Desk helper.')
  const history = cli('Priya Natarajan', ['instance', 'timeline', id])
  expect(history).toMatch(
    /Priya Natarajan for Diane Kaplan, through Desk helper {2}task\.prepared@1/
  )
  expect(history).toMatch(
    /Priya Natarajan for Diane Kaplan {2}step\.completed@1 .* {2}Prepared by Desk helper$/m
  )
  const audit = await eric.get<{ items: Record<string, unknown>[] }>(
    '/admin/audit?type=step.completed@1&limit=1'
  )
  expect(audit.items[0]).toMatchObject({
    actor: { displayName: 'Priya Natarajan' },
    standsFor: { displayName: 'Diane Kaplan' },
    prepared: { agent: { name: 'Desk helper' }, changed: false },
  })
  await done(diane.send('DELETE', `/me/absences/${other.id}`))
  await done(diane.send('DELETE', `/me/absences/${open}`))
})

test('AG-4 AS-8 I6 the right to prepare and what was prepared end with the period, at once', async () => {
  const id = await start(FORM, 'A second microscope')
  const { id: absence } = await done<{ id: string }>(
    diane.send('POST', '/me/absences', { standIn: priya.id, from: day(0), until: day(3) })
  )
  const helper = await agentOf(priya, 'Short helper', ['*'])
  const { version } = await priya.get<InstanceView>(`/instances/${id}`)
  const payload = { instanceId: id, version, outcome: 'reject', because: [{ field: 'summary' }] }
  await done(intent(helper, 'task.prepared@1', { ...payload, comment: 'Too expensive.' }))
  expect(cli('Priya Natarajan', ['task', 'show', id])).toContain('in the place of Diane Kaplan')
  expect((await priya.get<InstanceView>(`/instances/${id}`)).prepared).toHaveLength(1)
  await done(diane.send('DELETE', `/me/absences/${absence}`))
  await helper.get(`/instances/${id}`, 403)
  expect((await intent(helper, 'task.prepared@1', payload)).status).toBe(403)
  const after = await diane.get<InstanceView>(`/instances/${id}`)
  expect(after.prepared).toBeUndefined()
  expect(after.allowedOutcomes).toContain('approve')
})

/** One command of a person who signed in, and what it prints. */
function cli(who: string, args: readonly string[]): string {
  const env = {
    ...process.env,
    COFORMS_CREDENTIALS: join(tmpdir(), `coforms-place-${process.pid}`),
    COFORMS_SERVER: demo.origin,
  }
  const run = (rest: readonly string[]) =>
    spawnSync(
      process.execPath,
      ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...rest],
      { encoding: 'utf8', env }
    )
  expect(run(['login', '--as', who]).status).toBe(0)
  const { status, stdout, stderr } = run(args)
  rmSync(env.COFORMS_CREDENTIALS, { force: true })
  expect(status, stderr).toBe(0)
  return stdout
}

async function pdfText(data: Uint8Array): Promise<string> {
  const document = await pdfjs.getDocument({ data }).promise
  let text = ''
  for (let page = 1; page <= document.numPages; page += 1) {
    const content = await (await document.getPage(page)).getTextContent()
    text += `${content.items.map((item) => ('str' in item ? item.str : '')).join('')}\n`
  }
  return text
}
