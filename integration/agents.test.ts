import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { Log } from '../engine/operation.js'
import type {
  Agent,
  AgentList,
  AuditPage,
  InstanceView,
  TimelineEntry,
} from '../interface/client/client.js'
import {
  createDatabaseIfMissing,
  createPool,
  exportStore,
  importStore,
  readLog,
  runMigrations,
} from '../server/db.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'
import { type Demo, type DemoPerson, startDemo } from './demo.js'

// Issue #315, S19, AG-1 to AG-5, AC-1, ID-5, I4, I8, I14, ADR 0035: the keys of
// agents against a real server. James decides on two forms, and his agent has a
// key for one of them. The other form holds words that exist nowhere else, and
// every read with the key is searched for them.

let demo: Demo
let monica: DemoPerson
let james: DemoPerson
let eric: DemoPerson

const REPO = join(import.meta.dirname, '..')
const FORM = 'agent-open'
const OTHER = 'agent-closed'
const WORDS = ['zebrasubject', 'quaggaanswer', 'okapicomment', 'narwhalfile', OTHER, 'Closed form']
const DAY = 24 * 3_600_000

type Key = {
  readonly agent: Agent
  readonly key: string
  readonly read: (path: string) => Promise<Response>
  readonly get: <T>(path: string, status?: number) => Promise<T>
  readonly post: (type: string, payload: Record<string, unknown>) => Promise<Response>
  readonly send: (method: string, path: string, body?: unknown) => Promise<Response>
}

async function done(answer: Promise<Response>): Promise<Record<string, unknown>> {
  const given = await answer
  const text = await given.text()
  if (!given.ok) throw new Error(`${given.status} ${text}`)
  return text === '' ? {} : (JSON.parse(text) as Record<string, unknown>)
}

/** The requests that an agent makes: a bearer key, no cookie, no token of a page. */
function keyed(agent: Agent, key: string): Key {
  const send = (method: string, path: string, body?: unknown) =>
    fetch(`${demo.origin}/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  return {
    agent,
    key,
    send,
    read: (path) => send('GET', path),
    get: async <T>(path: string, status = 200) => {
      const answer = await send('GET', path)
      const text = await answer.text()
      if (answer.status !== status) throw new Error(`${path}: ${answer.status} ${text}`)
      return JSON.parse(text) as T
    },
    post: (type, payload) =>
      send('POST', '/operations', { id: randomUUID(), type, at: Date.now(), payload }),
  }
}

let made = 0

async function makeKey(
  who: DemoPerson,
  may: readonly string[],
  flows: readonly string[] = [FORM],
  name = `Desk helper ${++made}`
): Promise<Key> {
  const answer = await done(
    who.send('POST', '/me/agents', { name, may, flows, expiresAt: Date.now() + 30 * DAY })
  )
  return keyed(answer.agent as Agent, String(answer.key))
}

const versionOf = async (who: DemoPerson | Key, id: string) =>
  (await who.get<InstanceView>(`/instances/${id}`)).version

async function start(form: string, subject: string, credits: number): Promise<string> {
  const instanceId = randomUUID()
  const values = { summary: subject, credits, note: form === OTHER ? 'quaggaanswer' : 'fine' }
  await done(monica.post('instance.started@1', { flow: form, instanceId, values }))
  await done(
    monica.post('instance.submitted@1', {
      instanceId,
      version: await versionOf(monica, instanceId),
      values,
    })
  )
  return instanceId
}

let open = ''
let closed = ''

beforeAll(async () => {
  demo = await startDemo('agents')
  ;[monica, james, eric] = await Promise.all([
    demo.person('Monica Alvarez'),
    demo.person('James Caldwell'),
    demo.person('Eric Halvorsen'),
  ])
  for (const [slug, title] of [
    [FORM, 'Open form'],
    [OTHER, 'Closed form'],
  ] as const) {
    await done(eric.send('POST', '/flows', { slug, title }))
    const draft = await eric.get<{ version: number }>(`/flows/${slug}/draft`)
    const fields = [
      { control: 'text', key: 'summary', label: 'Summary' },
      { control: 'number', key: 'credits', label: 'Credits' },
      { control: 'text', key: 'note', label: 'Note' },
      { control: 'file', key: 'paper', label: 'Paper' },
    ]
    const definition = {
      schemaVersion: 2,
      title: '{summary}',
      steps: [
        { key: 'request', targets: [{ starter: 'starter' }], fields },
        {
          key: 'review',
          label: 'Review',
          targets: [{ user: james.id }],
          fields,
          editable: ['note'],
          outcomes: ['approve', 'reject', 'send_back'],
        },
      ],
    }
    await done(eric.send('PUT', `/flows/${slug}/draft`, { version: draft.version, definition }))
    await done(eric.send('POST', `/flows/${slug}/publish`, { version: draft.version }))
    for (const [who, resource, scopes] of [
      [monica, '', ['instance.start', 'flow.read']],
      [james, '', ['flow.read', 'instance.read', 'instance.timeline', 'flow.build']],
      [
        james,
        '/step:review',
        ['step.outcome:approve', 'step.outcome:reject', 'step.outcome:send_back'],
      ],
    ] as const) {
      await done(
        eric.post('config.grant.changed@1', {
          change: 'added',
          principal: who.id,
          scopes: [...scopes],
          resource: `flow:${slug}${resource}`,
        })
      )
    }
  }
  open = await start(FORM, 'plainsubject', 2)
  closed = await start(OTHER, 'zebrasubject', 7)
  const paper = await james.upload(
    `/instances/${closed}/files/paper?name=narwhalfile.pdf`,
    '%PDF-1.4\nokapi'
  )
  expect(paper.status).toBeLessThan(500)
  await done(
    james.post('comment.added@1', {
      instanceId: closed,
      text: 'okapicomment',
      mentions: [monica.id],
    })
  )
  await done(
    monica.post('comment.added@1', {
      instanceId: closed,
      text: 'okapicomment too',
      mentions: [james.id],
    })
  )
}, 180_000)

afterAll(() => demo?.stop())

test('AG-1 AG-5 the key is answered once, and the database holds only its hash', async () => {
  const made = await makeKey(james, ['prepare'])
  expect(made.key).toMatch(/^cfa_/)
  expect(made.agent).toMatchObject({
    name: 'Desk helper 1',
    person: { id: james.id },
    may: ['read', 'prepare'],
    flows: [FORM],
    state: 'active',
  })
  const list = await james.get<AgentList>('/me/agents')
  expect(list.agents.map(({ id }) => id)).toContain(made.agent.id)
  const secret = made.key.split('_').at(-1) ?? ''
  expect(JSON.stringify(list)).not.toContain(secret)
  for (const table of ['agent_keys', 'events']) {
    expect(
      queryDatabase(demo.databaseUrl, `select 1 from ${table} t where t::text like '%${secret}%'`)
    ).toEqual([])
  }
})

test('AG-1 AG-5 a key opens no session, sets no cookie and needs no token of a page', async () => {
  const agent = await makeKey(james, ['prepare'])
  const answer = await agent.read('/session')
  expect(answer.headers.getSetCookie()).toEqual([])
  expect(await answer.json()).toMatchObject({
    principal: { id: james.id },
    agent: { id: agent.agent.id, name: agent.agent.name, may: ['read', 'prepare'], flows: [FORM] },
    csrfToken: '',
  })
  await done(
    agent.post('comment.added@1', {
      instanceId: open,
      text: 'Looks complete',
      audience: 'deciders',
    })
  )
  // A cookie beside a key adds nothing: the key decides.
  const both = await fetch(`${demo.origin}/api/v1/me/agents`, {
    headers: { authorization: `Bearer ${agent.key}`, cookie: james.cookie },
  })
  expect(both.status).toBe(403)
})

test('AG-1 AG-3 a key without the permission is refused, and the answer says what it may do', async () => {
  const reader = await makeKey(james, ['read'])
  const refused = await reader.post('comment.added@1', { instanceId: open, text: 'x' })
  expect(refused.status).toBe(403)
  expect(await refused.json()).toMatchObject({ code: 'agent-refused', may: ['read'] })
  for (const [method, path] of [
    ['GET', '/me/agents'],
    ['POST', '/me/agents'],
    ['DELETE', `/me/agents/${reader.agent.id}`],
    ['POST', '/bulk'],
    ['GET', '/log'],
    ['GET', '/realtime/events'],
    ['POST', `/flows/${FORM}/publish`],
    ['GET', '/a-route-that-nobody-made'],
  ] as const) {
    const answer = await reader.send(method, path, method === 'GET' ? undefined : {})
    expect(answer.status, path).toBe(403)
    expect(await answer.json(), path).toMatchObject({ code: 'agent-refused' })
  }
})

test('AG-1 I8 a key for one form reads no word of another, whichever way it asks', async () => {
  const agent = await makeKey(james, ['build', 'fill', 'submit', 'prepare'])
  const { number } = await james.get<InstanceView>(`/instances/${closed}`)
  const one = `/instances/${closed}`
  const paths = [
    one,
    `/instances/${number}`,
    ...['pdf', 'timeline', 'comments', 'readers', 'mail', 'calls', 'files', 'files/paper'].map(
      (part) => `${one}/${part}`
    ),
    `${one}/pdf?step=review`,
    '/session',
    '/teams',
    '/flows',
    `/flows/${OTHER}`,
    `/flows/${OTHER}/draft`,
    `/flows/${OTHER}/diff`,
    `/flows/${OTHER}/grants`,
    `/flows/${OTHER}/board`,
    `/flows/${OTHER}/performance`,
    `/flows/${OTHER}/export.csv`,
    '/instances',
    '/instances?limit=100&fields=summary,note',
    `/instances?flow=${OTHER}`,
    '/instances/export.csv',
    `/instances/export.csv?flow=${OTHER}`,
    ...['my', 'available', 'started'].map((tab) => `/inbox?tab=${tab}`),
    ...['assigned', 'started', 'team', 'done'].map((tab) => `/inbox/requests?tab=${tab}`),
    '/unroutable',
    '/notifications?limit=100',
    '/notifications/count',
    '/reports/overview',
    '/reports/overview.csv',
    '/connectors',
    ...WORDS.flatMap((word) => [
      `/search?q=${encodeURIComponent(word)}`,
      `/instances?q=${encodeURIComponent(word)}`,
    ]),
  ]
  const leaks: string[] = []
  let person = 0
  for (const path of paths) {
    const asked = decodeURIComponent(/[?&](?:q|flow)=([^&]+)/.exec(path)?.[1] ?? '')
    const [mine, theirs] = await Promise.all([agent.read(path), james.read(path)])
    expect(mine.status, path).toBeLessThan(500)
    const [text, all] = await Promise.all([mine.text(), theirs.text()])
    for (const word of [...WORDS, closed, number]) {
      if (all.includes(word)) person += 1
      // An answer may say the question again, and a refusal the form that was named.
      if (word !== asked && !(path.includes(word) && !mine.ok) && text.includes(word)) {
        leaks.push(`${path}: ${word}`)
      }
    }
  }
  expect(leaks).toEqual([])
  // James reads the words himself, so the test looks in the right places.
  expect(person).toBeGreaterThan(30)
  // The key still reads its own form.
  expect(JSON.stringify(await agent.get('/instances?limit=100'))).toContain('plainsubject')
  expect(JSON.stringify(await agent.get('/search?q=plainsubject'))).toContain('plainsubject')
  expect((await agent.read(`/instances/${open}/pdf`)).status).toBe(200)
  // The counts are of its forms alone.
  const [inbox, his] = await Promise.all([
    agent.get<{ inbox?: number }>('/session'),
    james.get<{ inbox?: number }>('/session'),
  ])
  if (his.inbox !== undefined) expect(inbox.inbox).toBeLessThan(his.inbox)
})

test('AG-1 I8 a key changes nothing on another form, and starts nothing there', async () => {
  const agent = await makeKey(james, ['build', 'fill', 'submit', 'prepare'])
  const seq = Number(queryDatabase(demo.databaseUrl, 'select max(seq) from events')[0])
  const closedVersion = await versionOf(james, closed)
  const tries: readonly (readonly [string, Record<string, unknown>])[] = [
    ['instance.started@1', { flow: OTHER, instanceId: randomUUID(), values: {} }],
    ['comment.added@1', { instanceId: closed, text: 'x' }],
    [
      'task.prepared@1',
      {
        instanceId: closed,
        outcome: 'approve',
        because: [{ field: 'credits' }],
        version: closedVersion,
      },
    ],
  ]
  for (const [type, payload] of tries) {
    const answer = await agent.post(type, payload)
    expect([400, 403, 404], `${type} ${await answer.text()}`).toContain(answer.status)
  }
  const draft = await agent.send('PUT', `/flows/${OTHER}/draft`, { version: 1, definition: {} })
  expect(draft.status).toBe(403)
  const now = Number(queryDatabase(demo.databaseUrl, 'select max(seq) from events')[0])
  expect(now).toBe(seq)
})

test('AG-3 AG-4 A9 an agent prepares, a person decides, and the event names both', async () => {
  const agent = await makeKey(james, ['prepare'])
  const id = await start(FORM, 'To prepare', 3)
  const before = await james.get<InstanceView>(`/instances/${id}`)
  await done(
    agent.post('task.prepared@1', {
      instanceId: id,
      outcome: 'approve',
      comment: 'Within the limit of the program',
      because: [{ field: 'credits' }],
      version: before.version,
    })
  )
  const view = await james.get<InstanceView>(`/instances/${id}`)
  expect(view.status).toEqual(before.status)
  expect(view.prepared).toMatchObject([
    { agent: { name: agent.agent.name }, outcome: 'approve', outdated: false },
  ])
  // The requester reads of no preparation, in no read of theirs (AG-4).
  for (const path of ['', '/timeline', '/pdf']) {
    const answer = await monica.read(`/instances/${id}${path}`)
    const text = path === '/pdf' ? await textOfPdf(answer) : await answer.text()
    expect(text, path).not.toContain('Within the limit')
  }
  for (const type of ['step.completed@1', 'step.claimed@1', 'step.sent-back@1']) {
    const refused = await agent.post(type, { instanceId: id, outcome: 'approve' })
    expect(refused.status, type).toBe(403)
    expect(await refused.json(), type).toMatchObject({ code: 'agent-refused' })
  }
  await done(
    james.post('step.claimed@1', { instanceId: id, expectedVersion: await versionOf(james, id) })
  )
  await done(
    james.post('step.completed@1', {
      instanceId: id,
      version: await versionOf(james, id),
      outcome: 'approve',
      comment: 'Fine for this term',
      values: {},
      prepared: { id: view.prepared?.[0]?.id },
    })
  )
  const timeline = await james.get<TimelineEntry[]>(`/instances/${id}/timeline`)
  expect(timeline.find(({ type }) => type === 'task.prepared@1')).toMatchObject({
    actor: james.id,
    agent: { name: agent.agent.name },
  })
  expect(timeline.find(({ type }) => type === 'step.completed@1')).toMatchObject({
    actor: james.id,
    prepared: { changed: true, agent: { name: agent.agent.name } },
  })
  const pdf = await textOfPdf(await james.read(`/instances/${id}/pdf`))
  expect(pdf).toContain(`Prepared by ${agent.agent.name}, changed by James Caldwell`)
  const audit = await eric.get<AuditPage>(`/admin/audit?agent=${agent.agent.id}`)
  expect(audit.items.map(({ type }) => type)).toContain('task.prepared@1')
  // An administrator reads that it happened and not what it says (I8, VT-4).
  expect(JSON.stringify(audit)).not.toContain('Within the limit')
  const csv = await (await eric.read(`/admin/audit.csv?agent=${agent.agent.id}`)).text()
  expect(csv).toContain(agent.agent.name)
  expect(csv).not.toContain('Within the limit')
})

test('AG-2 I2 the same operation twice is one event, and another id is another', async () => {
  const agent = await makeKey(james, ['prepare'])
  const id = await start(FORM, 'Twice', 1)
  const operation = {
    id: randomUUID(),
    type: 'task.prepared@1',
    at: Date.now(),
    payload: {
      instanceId: id,
      outcome: 'approve',
      because: [{ field: 'credits' }],
      version: await versionOf(james, id),
    },
  }
  const [first, second] = [
    await agent.send('POST', '/operations', operation),
    await agent.send('POST', '/operations', operation),
  ]
  expect([first?.ok, second?.ok]).toEqual([true, true])
  expect(
    queryDatabase(
      demo.databaseUrl,
      `select count(*) from events where type = 'task.prepared@1' and payload->>'instanceId' = '${id}'`
    )
  ).toEqual(['1'])
  expect(
    queryDatabase(
      demo.databaseUrl,
      `select distinct via from events where payload->>'instanceId' = '${id}' and via is not null`
    )
  ).toEqual([agent.agent.id])
})

test('AG-2 AG-3 the agent fills and submits a request of its person, and never one of another', async () => {
  const agent = await makeKey(monica, ['fill', 'submit'])
  const filler = await makeKey(monica, ['fill'])
  const id = randomUUID()
  const values = { summary: 'By an agent', credits: 1, note: 'x' }
  await done(filler.post('instance.started@1', { flow: FORM, instanceId: id, values }))
  const submit = async (who: Key) =>
    who.post('instance.submitted@1', { instanceId: id, version: await versionOf(who, id), values })
  expect((await submit(filler)).status).toBe(403)
  await done(submit(agent))
  const entries = await monica.get<TimelineEntry[]>(`/instances/${id}/timeline`)
  expect(entries.filter(({ agent: by }) => by !== undefined).length).toBeGreaterThan(1)
  // The person who gets the task reads in the bell that an agent sent it.
  const bell = await (await james.read('/notifications?limit=20')).text()
  expect(bell).toContain(agent.agent.name)
})

test('S19 DX-3 the commands of the story: make a key, prepare, be refused, decide, end it', async () => {
  const id = await start(FORM, 'By the command line', 2)
  const directory = mkdtempSync(join(tmpdir(), 'coforms-agents-cli-'))
  const run = (args: readonly string[], key?: string) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          COFORMS_SERVER: demo.origin,
          COFORMS_CREDENTIALS: join(directory, 'credentials.json'),
          ...(key === undefined ? {} : { COFORMS_AGENT_KEY: key }),
        },
      }
    )
    return { status, text: stdout + stderr }
  }
  const good = (args: readonly string[], key?: string) => {
    const result = run(args, key)
    expect(result.status, result.text).toBe(0)
    return result.text
  }
  try {
    good(['login', '--as', 'James Caldwell'])
    const name = 'Command helper'
    const permissions = ['--may', 'read,prepare', '--flow', FORM, '--days', '30']
    const made = good(['agent', 'add', name, ...permissions])
    expect(made).toContain(`it may read and prepare on ${FORM} until`)
    const key = /cfa_\S+/.exec(made)?.[0]
    good(
      [
        ...['task', 'prepare', id, '--outcome', 'approve', '--set', 'note=checked'],
        ...['--comment', 'Within the limit', '--because', 'credits', '--because', 'It is small'],
      ],
      key
    )
    const refused = run(['task', 'complete', id, '--outcome', 'approve'], key)
    expect(refused.status).toBe(1)
    expect(refused.text).toContain('a person has to do this')
    expect(refused.text).toContain('may read and prepare')
    const shown = good(['task', 'show', id])
    expect(shown).toContain(`prepared by ${name} for ${james.id}, not decided: approve`)
    expect(shown).toContain('because of Credits')
    expect(shown).toContain('because "It is small"')
    good(['task', 'claim', id])
    good(['task', 'complete', id, '--outcome', 'approve', '--use-prepared'])
    const entries = await james.get<TimelineEntry[]>(`/instances/${id}/timeline`)
    expect(entries.find(({ type }) => type === 'step.completed@1')).toMatchObject({
      actor: james.id,
      comment: 'Within the limit',
      prepared: { changed: false, agent: { name } },
    })
    const history = good(['instance', 'timeline', id])
    expect(history).toContain(`, through ${name}  task.prepared@1`)
    expect(history).toContain(`Prepared by ${name}`)
    const listed = JSON.parse(good(['agent', 'list', '--json'])) as { agents: Agent[] }
    expect(listed.agents.find((agent) => agent.name === name)?.lastUsedAt).toBeGreaterThan(0)
    expect(good(['agent', 'activity', name])).toContain('REQ-')
    expect(good(['agent', 'end', name])).toContain('no longer works')
    expect(run(['task', 'show', id], key).text).toContain('401')

    // A person sets aside what they do not want, and only their own.
    const other = await start(FORM, 'To set aside', 2)
    const again = /cfa_\S+/.exec(good(['agent', 'add', name, ...permissions]))?.[0]
    good(['task', 'prepare', other, '--outcome', 'reject', '--because', 'credits'], again)
    good(['task', 'set-aside', other, '--agent', name])
    expect(good(['task', 'show', other])).not.toContain('prepared by')
    expect(run(['task', 'set-aside', other]).text).toContain('nothing is prepared for you')

    good(['login', '--as', 'Eric Halvorsen'])
    expect(good(['agent', 'list', '--all'])).toContain('James Caldwell')
    good(['agent', 'end', name, '--all'])
    expect(run(['task', 'list'], again).text).toContain('401')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('AC-1 a grant that James loses, his agents lose at the same moment', async () => {
  const agent = await makeKey(james, ['prepare'])
  const id = await start(FORM, 'Lost grant', 1)
  const payload = {
    instanceId: id,
    outcome: 'reject',
    because: [{ field: 'credits' }],
    version: await versionOf(james, id),
  }
  const grant = {
    principal: james.id,
    scopes: ['step.outcome:reject'],
    resource: `flow:${FORM}/step:review`,
  }
  await done(agent.post('task.prepared@1', payload))
  const revoke = await eric.post('config.grant.changed@1', {
    change: 'revoked',
    ...grant,
    scopes: ['step.outcome:approve', 'step.outcome:reject', 'step.outcome:send_back'],
  })
  expect(revoke.ok, await revoke.clone().text()).toBe(true)
  const refused = await agent.post('task.prepared@1', payload)
  expect(refused.status).toBe(403)
  await done(
    eric.post('config.grant.changed@1', {
      change: 'added',
      ...grant,
      scopes: ['step.outcome:approve', 'step.outcome:reject', 'step.outcome:send_back'],
    })
  )
})

test('AG-1 a key has its own limit of changes, and another key goes on', async () => {
  const [busy, calm] = [await makeKey(james, ['prepare']), await makeKey(james, ['prepare'])]
  const answers = await Promise.all(
    Array.from({ length: 70 }, () => busy.post('comment.added@1', { instanceId: open, text: '' }))
  )
  expect(answers.map(({ status }) => status)).toContain(429)
  await done(
    calm.post('comment.added@1', { instanceId: open, text: 'Still here', audience: 'deciders' })
  )
  expect((await busy.read('/session')).status).toBe(200)
})

test('AG-1 AG-5 an ended key answers 401 at once, and an administrator ends any of them', async () => {
  const [first, second] = [await makeKey(james, ['read']), await makeKey(james, ['read'])]
  expect((await james.send('DELETE', `/me/agents/${first.agent.id}`)).status).toBe(204)
  expect((await first.read('/session')).status).toBe(401)
  // Nobody ends the agent of another person without the right to.
  expect((await monica.send('DELETE', `/me/agents/${second.agent.id}`)).status).toBe(404)
  expect((await monica.read('/admin/agents')).status).toBe(403)
  expect((await monica.send('DELETE', `/admin/agents/${second.agent.id}`)).status).toBe(403)
  const all = await eric.get<AgentList>('/admin/agents')
  expect(all.agents.map(({ id }) => id)).toContain(second.agent.id)
  expect((await eric.send('DELETE', `/admin/agents/${second.agent.id}`)).status).toBe(204)
  expect((await second.read('/session')).status).toBe(401)
  const ended = (await james.get<AgentList>('/me/agents')).agents.find(
    ({ id }) => id === second.agent.id
  )
  expect(ended).toMatchObject({ state: 'ended', endedBy: { displayName: 'Eric Halvorsen' } })
})

test('AG-1 a date that is missing, passed or past the longest one is refused', async () => {
  for (const expiresAt of [undefined, Date.now() - 1, Date.now() + 366 * DAY]) {
    const answer = await james.send('POST', '/me/agents', {
      name: 'Too long',
      may: ['read'],
      flows: [FORM],
      expiresAt,
    })
    expect(answer.status, String(expiresAt)).toBe(400)
  }
  const wrong = await fetch(`${demo.origin}/api/v1/session`, {
    headers: { authorization: `Bearer cfa_${randomUUID()}_${'0'.repeat(64)}` },
  })
  expect(wrong.status).toBe(401)
})

test('AG-5 I14 a person who leaves takes their agents along, in one transaction', async () => {
  const users = await eric.get<{ id: string; displayName: string }[]>('/admin/users')
  const leaver = users.at(-1)
  if (leaver === undefined) throw new Error('the demo has nobody')
  await done(
    eric.post('config.grant.changed@1', {
      change: 'added',
      principal: leaver.id,
      scopes: ['instance.start', 'flow.read'],
      resource: `flow:${FORM}`,
    })
  )
  const agent = await makeKey(await demo.person(leaver.displayName), ['read'], [FORM], 'Leaver bot')
  expect((await agent.read('/session')).status).toBe(200)
  const preview = await eric.get<{ agents: unknown }>(`/admin/users/${leaver.id}/deactivation`)
  expect(preview.agents).toEqual([{ id: agent.agent.id, name: 'Leaver bot' }])
  await done(eric.send('POST', `/admin/users/${leaver.id}/deprovision`, {}))
  expect((await agent.read('/session')).status).toBe(401)
  const seqs = queryDatabase(
    demo.databaseUrl,
    `select type from events where payload->>'agent' = '${agent.agent.id}'
       or (type = 'user.deprovisioned@1' and payload->>'principal' = '${leaver.id}') order by seq`
  )
  expect(seqs).toEqual(['config.agent.changed@1', 'config.agent.changed@1', 'user.deprovisioned@1'])
})

test('I4 AG-2 a rebuild of the projections keeps the agents and their keys', async () => {
  const agent = await makeKey(james, ['read'])
  const run = spawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      join(REPO, 'cli', 'main.ts'),
      'admin',
      'rebuild',
      '--database-url',
      demo.databaseUrl,
    ],
    { encoding: 'utf8' }
  )
  expect(run.status, run.stderr + run.stdout).toBe(0)
  expect((await agent.read('/session')).status).toBe(200)
})

test('I4 AG-5 a backup keeps who an agent acted for, and holds no key', async () => {
  const restoredUrl = databaseUrlForRun(testDatabaseUrl(), 'agents_restored')
  const drop = () =>
    queryDatabase(
      testDatabaseUrl(),
      `drop database if exists "${new URL(restoredUrl).pathname.slice(1)}" with (force)`
    )
  drop()
  await createDatabaseIfMissing(restoredUrl)
  const [pool, restored] = [createPool(demo.databaseUrl), createPool(restoredUrl)]
  try {
    await runMigrations(restored)
    const backup = await exportStore(pool, 'test', 1)
    expect(backup.format).toBe(3)
    const hashes = queryDatabase(
      demo.databaseUrl,
      "select secret_hash from agent_keys where secret_hash <> ''"
    )
    expect(hashes.length).toBeGreaterThan(0)
    const text = JSON.stringify(backup)
    expect(hashes.filter((hash) => text.includes(hash))).toEqual([])
    await importStore(restored, JSON.parse(text))
    const vias = (log: Log) => log.map(({ operationId, via }) => [operationId, via])
    expect(vias(await readLog(restored))).toEqual(vias(await readLog(pool)))
    expect(queryDatabase(restoredUrl, 'select count(*) from agent_keys')).toEqual(['0'])
  } finally {
    await Promise.all([pool.end(), restored.end()])
    drop()
  }
})

async function textOfPdf(answer: Response): Promise<string> {
  const data = new Uint8Array(await answer.arrayBuffer())
  const document = await pdfjs.getDocument({ data, useSystemFonts: true }).promise
  const pages: string[] = []
  for (let page = 1; page <= document.numPages; page += 1) {
    const content = await (await document.getPage(page)).getTextContent()
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(''))
  }
  return pages.join('\n')
}
