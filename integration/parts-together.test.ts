import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type {
  InboxPage,
  InstanceView,
  NotificationList,
  TimelineEntry,
} from '../interface/client/client.js'
import type { Call } from '../mcp/api.js'
import { kitOf } from '../mcp/kit.js'
import { loadConfig } from '../server/config.js'
import { newOperationId } from '../server/ids.js'
import { startWorker } from '../server/worker.js'
import { type Demo, type DemoPerson, startDemo } from './demo.js'
import { catchMail } from './mailbox.js'

// Issues #315, #316, #317 and #318, S19, S20, S21, AG-4, AG-6, AS-8, WF-6: an
// agent, a stand-in and the parts of a step on a real server. Diane is in legal
// and in finance and away, Priya stands in for her and is in the office that
// installs things, and an agent of Priya prepares.

const REPO = join(import.meta.dirname, '..')
const FORM = 'parts-together'
const DAY = 24 * 3_600_000
const day = (offset: number): string =>
  new Date(Date.now() + offset * DAY).toISOString().slice(0, 10)
const HELPER = 'Desk helper'

let demo: Demo
let monica: DemoPerson
let diane: DemoPerson
let priya: DemoPerson
let eric: DemoPerson
let absence = ''
// biome-ignore lint/suspicious/noExplicitAny: a test reads the data of any tool.
let use: (tool: string, values?: Record<string, unknown>) => Promise<any>

async function done<T = Record<string, unknown>>(answer: Promise<Response>): Promise<T> {
  const given = await answer
  const text = await given.text()
  if (!given.ok) throw new Error(`${given.status} ${text}`)
  return (text === '' ? {} : JSON.parse(text)) as T
}

/** The tools of an assistant with a key of one person. */
async function toolsOf(who: DemoPerson): Promise<typeof use> {
  const { key } = await done<{ key: string }>(
    who.send('POST', '/me/agents', {
      name: HELPER,
      may: ['read', 'prepare'],
      flows: ['*'],
      expiresAt: Date.now() + 30 * DAY,
    })
  )
  const call: Call = async (method, path, body) => {
    const response = await fetch(`${demo.origin}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: await response.json() }
  }
  const kit = kitOf(
    { call, clock: () => Date.now(), ids: newOperationId, origin: demo.origin },
    '1',
    '{}'
  )
  return async (tool, values = {}) => {
    const result = await kit.callTool(tool, values)
    if (result.isError) throw new Error(result.content[0]?.text)
    return { ...result.structuredContent, said: result.content[0]?.text }
  }
}

async function start(summary: string): Promise<{ id: string; number: string }> {
  const instanceId = randomUUID()
  const values = { summary }
  await done(monica.post('instance.started@1', { flow: FORM, instanceId, values }))
  const { version, number } = await monica.get<InstanceView>(`/instances/${instanceId}`)
  await done(monica.post('instance.submitted@1', { instanceId, version, values }))
  return { id: instanceId, number }
}

const read = (who: DemoPerson, id: string): Promise<InstanceView> =>
  who.get<InstanceView>(`/instances/${id}`)

beforeAll(async () => {
  demo = await startDemo('parts_together')
  ;[monica, diane, priya, eric] = (await Promise.all(
    ['Monica Alvarez', 'Diane Kaplan', 'Priya Natarajan', 'Eric Halvorsen'].map(demo.person)
  )) as [DemoPerson, DemoPerson, DemoPerson, DemoPerson]
  const fields = [{ control: 'text', key: 'summary', label: 'Summary' }]
  const outcomes = ['approve', 'reject', 'send_back']
  await done(eric.send('POST', '/flows', { slug: FORM, title: 'Parts together' }))
  const { version } = await eric.get<{ version: number }>(`/flows/${FORM}/draft`)
  const parts = [
    { key: 'legal', label: 'Legal', targets: [{ user: diane.id }] },
    { key: 'finance', targets: [{ user: diane.id }, { user: eric.id }], completion: 'all' },
    { key: 'office', targets: [{ user: priya.id }] },
  ]
  const transitions = { reject: { end: 'rejected' } }
  const definition = {
    schemaVersion: 2,
    title: '{summary}',
    steps: [
      { key: 'request', targets: [{ starter: 'starter' }], fields },
      { key: 'review', label: 'Reviews', parts, fields, outcomes, transitions },
      { key: 'record', targets: [{ user: eric.id }], fields, outcomes: ['file'] },
    ],
  }
  await done(eric.send('PUT', `/flows/${FORM}/draft`, { version, definition }))
  await done(eric.send('POST', `/flows/${FORM}/publish`, { version }))
  const scopes = outcomes.map((outcome) => `step.outcome:${outcome}`)
  for (const [who, resource, given] of [
    [monica, '', ['instance.start']],
    [priya, '', ['instance.start']],
    [diane, '/step:review', scopes],
    [priya, '/step:review', scopes],
    [eric, '/step:review', scopes],
  ] as const) {
    const payload = { principal: who.id, scopes: given, resource: `flow:${FORM}${resource}` }
    await done(eric.post('config.grant.changed@1', { change: 'added', ...payload }))
  }
  const period = { standIn: priya.id, from: day(0), until: day(3), flows: [FORM] }
  absence = (await done<{ id: string }>(diane.send('POST', '/me/absences', period))).id
  use = await toolsOf(priya)
}, 180_000)

afterAll(() => demo?.stop())

test('AG-6 WF-6 AS-8 the tools name the parts of the person, for whom each one is, and take one at a time', async () => {
  const { id, number: request } = await start('A bandsaw')
  const { steps } = await use('read_form', { form: FORM })
  expect(steps[1]).toMatchObject({
    name: 'Reviews',
    decidedBy: 'each part that applies must approve; parts says who decides',
    parts: [
      { part: 'legal', name: 'Legal', who: ['one named person'] },
      { part: 'finance', name: 'Finance', decidedBy: 'everybody who is asked must approve' },
      { part: 'office', shows: ['summary'] },
    ],
  })
  const tasks = await use('my_tasks')
  const row = tasks.requests.find((one: { request: string }) => one.request === request)
  expect(row.yourParts).toEqual([
    { part: 'legal', name: 'Legal' },
    { part: 'finance', name: 'Finance' },
    { part: 'office', name: 'Office' },
  ])
  const held = await use('read_request', { request })
  expect(held.yourParts).toMatchObject([
    { part: 'legal', inPlaceOf: 'Diane Kaplan', canChoose: ['approve', 'reject', 'send_back'] },
    { part: 'finance', inPlaceOf: 'Diane Kaplan' },
    { part: 'office' },
  ])
  expect(held.yourParts[2]).not.toHaveProperty('inPlaceOf')
  expect(held).not.toHaveProperty('inPlaceOf')
  expect(held.said).toContain(
    'may decide on it, for Legal in the place of Diane Kaplan, who is away, for Finance in the place of Diane Kaplan, who is away and for Office.'
  )
  const proposal = { request, outcome: 'approve', because: [{ answer: 'summary' }] }
  await expect(use('prepare_decision', proposal)).rejects.toThrow(
    /more than one part of this step: legal \(Legal\), finance \(Finance\) and office \(Office\)/
  )
  await expect(use('prepare_decision', { ...proposal, part: 'tax' })).rejects.toThrow(
    /The part .tax. does not wait for the person/
  )
  const prepared = await use('prepare_decision', { ...proposal, part: 'legal' })
  expect(prepared).toMatchObject({
    part: 'legal',
    preparedFor: 'Priya Natarajan',
    inPlaceOf: 'Diane Kaplan',
  })
  expect(prepared.said).toMatch(/on REQ-\d+ for Legal is in front of Priya Natarajan/)
  await use('prepare_decision', { ...proposal, part: 'office' })
  const after = await use('read_request', { request })
  expect(after.writtenByPeople.prepared).toMatchObject([
    { part: 'office', for: 'Priya Natarajan' },
    { part: 'legal', for: 'Priya Natarajan', inPlaceOf: 'Diane Kaplan' },
  ])
  // Eric decides for finance, so what is for the other parts is not his to read.
  expect((await read(eric, id)).prepared).toBeUndefined()
  expect((await read(diane, id)).prepared).toBeUndefined()
})

test('AG-4 AS-8 WF-6 every record says who decided, for whom, for which part and who prepared it', async () => {
  const { id, number: request } = await start('A lathe')
  const comment = 'The contract is ours.'
  const reasons = [{ reason: 'We wrote the contract.' }]
  await use('prepare_decision', {
    request,
    part: 'legal',
    outcome: 'approve',
    comment,
    because: reasons,
  })
  const shown = cli('Priya Natarajan', ['task', 'show', id])
  expect(shown).toContain(
    'you decide for legal in the place of Diane Kaplan, finance in the place of Diane Kaplan and office'
  )
  expect(shown).toMatch(/prepared by Desk helper for .* in the place of Diane Kaplan \(legal\)/)
  const decide = ['task', 'decide', id, '--outcome', 'approve', '--part', 'legal', '--use-prepared']
  expect(cli('Priya Natarajan', decide)).toBe(`decided approve on ${id} for Diane Kaplan (legal)\n`)
  // The proposal is gone with its part, and the rest of the step goes on.
  const view = await read(priya, id)
  expect(view.prepared).toBeUndefined()
  expect(view.myParts?.map(({ key }) => key)).toEqual(['finance', 'office'])

  const entries = await monica.get<TimelineEntry[]>(`/instances/${id}/timeline`)
  expect(entries.find(({ type }) => type === 'step.decided@1')).toMatchObject({
    actor: priya.id,
    standsFor: diane.id,
    part: 'legal',
    partLabel: 'Legal',
    prepared: { changed: false, agent: { name: HELPER } },
  })
  expect(cli('Priya Natarajan', ['instance', 'timeline', id])).toMatch(
    /Priya Natarajan for Diane Kaplan {2}step\.decided@1 {2}review\/legal {2}approve .* {2}Prepared by Desk helper$/m
  )
  const pdf = await monica.read(`/instances/${id}/pdf`)
  const text = await pdfText(new Uint8Array(await pdf.arrayBuffer()))
  expect(text).toMatch(/Reviews: Legal Priya Natarajan for Diane Kaplan Approved/)
  expect(text).toContain('Prepared by Desk helper.')
  const audit = await eric.get<{ items: Record<string, unknown>[] }>(
    '/admin/audit?type=step.decided@1&limit=1'
  )
  expect(audit.items[0]).toMatchObject({
    actor: { displayName: 'Priya Natarajan' },
    standsFor: { displayName: 'Diane Kaplan' },
    partLabel: 'Legal',
    prepared: { agent: { name: HELPER }, changed: false },
  })
})

test('SE-2 AS-8 WF-6 the emails say for whom and for which part', async () => {
  const { id } = await start('A crane')
  const { version } = await read(priya, id)
  const rejection = { instanceId: id, version, part: 'legal', outcome: 'reject' }
  await done(priya.post('step.decided@1', { ...rejection, comment: 'Not on this contract.' }))
  const mail = await catchMail()
  const worker = startWorker(workerConfig(mail.port))
  try {
    const about = () =>
      mail
        .texts()
        .map((text) => text.replace(/\s+/g, ' '))
        .filter((text) => text.includes('A crane'))
    await expect
      .poll(() => about().some((text) => text.includes('rejected your request')), {
        timeout: 30_000,
      })
      .toBe(true)
    const all = about().join('\n')
    expect(all).toContain('Monica Alvarez asks for your approval (Reviews, Legal and Finance).')
    expect(all).toContain(
      'Monica Alvarez asks for Diane Kaplan’s approval (Reviews, Legal and Finance).'
    )
    expect(all).toContain('Monica Alvarez asks for your approval (Reviews, Office).')
    expect(all).toContain(
      'Priya Natarajan (for Diane Kaplan) rejected your request (Reviews, Legal).'
    )
  } finally {
    await worker.stop()
    await mail.stop()
  }
})

test('AS-8 WF-6 a try of the form says for which part somebody is away', async () => {
  const data = join(tmpdir(), `coforms-parts-try-${process.pid}.json`)
  writeFileSync(data, JSON.stringify({ summary: 'A lift' }))
  const said = cli('Eric Halvorsen', ['flow', 'dry-run', FORM, '--data', data])
  rmSync(data, { force: true })
  expect(said).toContain('away: Diane Kaplan (review/legal); Priya Natarajan stands in')
  expect(said).toContain('away: Diane Kaplan (review/finance); Priya Natarajan stands in')
})

test('VT-1 VT-11 AS-8 WF-6 the inbox and the bell name the parts, and with the period only the own one stays', async () => {
  const { id } = await start('A drill')
  const row = async (who: DemoPerson) =>
    (await who.get<InboxPage>('/inbox/requests?tab=assigned&limit=100')).items.find(
      (one) => one.id === id
    )
  expect((await row(priya))?.myParts).toEqual(['legal', 'finance', 'office'])
  expect((await row(diane))?.myParts).toEqual(['legal', 'finance'])
  const news = async (who: DemoPerson) =>
    (await who.get<NotificationList>('/notifications')).items
      .filter((one) => one.request.id === id)
      .map(({ partLabel, standsFor }) => [partLabel, standsFor?.displayName])
  expect(await news(priya)).toEqual(
    expect.arrayContaining([
      ['Office', undefined],
      ['Legal and Finance', 'Diane Kaplan'],
    ])
  )
  const helped = { instanceId: id, version: (await read(priya, id)).version, part: 'finance' }
  await done(diane.send('DELETE', `/me/absences/${absence}`))
  expect((await row(priya))?.myParts).toEqual(['office'])
  const refused = await priya.post('step.decided@1', { ...helped, outcome: 'approve' })
  expect(refused.status).toBe(403)
})

test('SE-2 AS-8 WF-6 the message at the end of a period says which part each decision was for', async () => {
  const mail = await catchMail()
  const worker = startWorker(workerConfig(mail.port))
  const over = () =>
    mail
      .texts()
      .find((text) => /^Subject: Your absence is over/m.test(text))
      ?.replace(/\s+/g, ' ')
  try {
    await expect.poll(over, { timeout: 30_000 }).toContain('A crane, Rejected at Reviews, Legal')
  } finally {
    await worker.stop()
    await mail.stop()
  }
})

const workerConfig = (port: number) =>
  loadConfig(
    new Map([
      ['--database-url', [demo.databaseUrl]],
      ['--public-url', [demo.origin]],
      ['--identity-provider', ['demo']],
      ['--directory-sync-seconds', ['0']],
      ['--smtp-url', [`smtp://127.0.0.1:${port}`]],
    ]),
    {}
  )

/** One command of a person who signed in, and what it prints. */
function cli(who: string, args: readonly string[]): string {
  const env = {
    ...process.env,
    COFORMS_CREDENTIALS: join(tmpdir(), `coforms-parts-${process.pid}`),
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
