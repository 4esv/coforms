import { afterAll, beforeAll, expect, test } from 'vitest'
import { type Config, defaultConfig } from '../server/config.js'
import {
  appendOperation,
  createDatabaseIfMissing,
  createPool,
  fireDueTimers,
  rebuild,
  runMigrations,
} from '../server/db.js'
import { createDirectoryUser } from '../server/demoDirectory.js'
import { useDirectoryPool } from '../server/directory.js'
import { createApp } from '../server/http.js'
import { databaseUrlForRun, queryDatabase, testDatabaseUrl } from './config.js'

// #317, S20, WF-6, ADR 0037: the parts of a step over the real application and
// PostgreSQL: the intents, the projections, the timers and the rebuild. The
// suite sends the requests to the application itself and fires the timers with
// a clock of its own.

const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'step_parts')
const config: Config = {
  ...defaultConfig,
  databaseUrl,
  identity: { provider: 'demo', demoKey: '' },
}
let pool: ReturnType<typeof createPool>
let app: ReturnType<typeof createApp>

type Person = Awaited<ReturnType<typeof person>>
type Row = Record<string, unknown>
type Part = { key: string; state: string; pending: string[]; condition?: unknown } & Row
const people = {} as Record<'sam' | 'lee' | 'ana' | 'kim' | 'jo' | 'priya', Person>

const drop = (): void => {
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

async function person(displayName: string) {
  const email = `${displayName.toLowerCase()}@example.org`
  const { id } = await createDirectoryUser(config, { email, displayName })
  const opened = await app.request('/api/v1/auth/demo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ principal: id }),
  })
  const { csrfToken } = (await opened.json()) as { csrfToken: string }
  const cookie = opened.headers.get('set-cookie')?.split(';')[0] ?? ''
  const ask = async (method: string, path: string, body?: object) => {
    const response = await app.request(path, {
      method,
      headers: { cookie, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: response.status, body: (await response.json()) as Row }
  }
  const send = async (method: string, path: string, body?: object) => {
    const answer = await ask(method, path, body)
    expect(answer.status, JSON.stringify(answer.body)).toBeLessThan(300)
    return answer.body
  }
  const intent = (type: string, payload: object) => ({
    id: crypto.randomUUID(),
    type,
    at: Date.now(),
    payload,
  })
  const act = (type: string, payload: object) =>
    send('POST', '/api/v1/operations', intent(type, payload))
  const tryTo = (type: string, payload: object) =>
    ask('POST', '/api/v1/operations', intent(type, payload))
  return { id, name: displayName, send, ask, act, tryTo }
}

async function grant(principal: string, scopes: readonly string[], resource: string) {
  await appendOperation(pool, {
    id: crypto.randomUUID(),
    type: 'config.grant.changed@1',
    at: 1,
    actor: 'setup',
    payload: { principal, scopes, resource },
  })
}

async function publishFlow(slug: string, parts: readonly object[]) {
  const { priya, sam, lee, ana, kim, jo } = people
  await grant(
    priya.id,
    ['flow.build', 'flow.edit', 'flow.read', 'task.reassign', 'instance.read'],
    `flow:${slug}`
  )
  for (const { id } of [sam, priya]) await grant(id, ['instance.start'], `flow:${slug}`)
  for (const { id } of [lee, ana, kim, jo, priya]) {
    const outcomes = ['approve', 'reject', 'send_back'].map((name) => `step.outcome:${name}`)
    await grant(id, [...outcomes, 'instance.read'], `flow:${slug}/step:review`)
  }
  const definition = {
    schemaVersion: 2,
    steps: [
      {
        key: 'request',
        targets: [{ starter: 'starter' }],
        fields: [
          { key: 'title', control: 'text' },
          { key: 'amount', control: 'number' },
        ],
        editable: ['title', 'amount'],
      },
      {
        key: 'review',
        label: 'Reviews',
        outcomes: ['approve', 'reject', 'send_back'],
        reminderMinutes: 30,
        parts,
      },
      { key: 'order', targets: [{ user: priya.id }], outcomes: ['file'] },
    ],
  }
  await priya.send('POST', '/api/v1/flows', { slug })
  await priya.send('PUT', `/api/v1/flows/${slug}/draft`, { version: 1, definition })
  await priya.send('POST', `/api/v1/flows/${slug}/publish`, { version: 1 })
}

beforeAll(async () => {
  drop()
  await createDatabaseIfMissing(databaseUrl)
  pool = createPool(databaseUrl)
  await runMigrations(pool)
  useDirectoryPool(config, pool)
  app = createApp(config, pool)
  for (const name of ['Sam', 'Lee', 'Ana', 'Kim', 'Jo', 'Priya'] as const) {
    people[name.toLowerCase() as keyof typeof people] = await person(name)
  }
  const { lee, ana, kim, jo } = people
  const users = (...list: readonly Person[]) => list.map(({ id }) => ({ user: id }))
  await publishFlow('purchase', [
    { key: 'legal', label: 'Legal', targets: users(lee, ana) },
    {
      key: 'finance',
      label: 'Finance',
      targets: users(ana, kim),
      completion: { count: 2 },
      skipWhen: { '<=': [{ var: 'amount' }, 5000] },
    },
    { key: 'it', label: 'IT', targets: users(jo), deadlineMinutes: 60 },
  ])
  await publishFlow('gap', [
    { key: 'legal', label: 'Legal', targets: users(lee) },
    { key: 'it', label: 'IT', targets: [{ team: 'nobody-yet' }] },
  ])
}, 120_000)

afterAll(async () => {
  await pool?.end()
  drop()
})

async function submit(amount: number, flow = 'purchase'): Promise<string> {
  const instanceId = crypto.randomUUID()
  const values = { title: 'A telescope', amount }
  await people.sam.act('instance.started@1', { flow, instanceId, values })
  await people.sam.act('instance.submitted@1', { instanceId, version: 0, values: {} })
  return instanceId
}

async function requestOf(instanceId: string, reader = people.priya) {
  const answer = await reader.send('GET', `/api/v1/instances/${instanceId}`)
  const { version, status, tracker } = answer as {
    version: number
    status: { currentStep?: string } & Row
    tracker: ({ key: string; parts?: Part[] } & Row)[]
  }
  const step = tracker.find(({ key }) => key === 'review')
  return { version, status, parts: step?.parts ?? [] }
}

async function decision(who: Person, instanceId: string, part?: string, outcome = 'approve') {
  const { version } = await requestOf(instanceId)
  return who.tryTo('step.decided@1', {
    instanceId,
    version,
    outcome,
    values: {},
    ...(part === undefined ? {} : { part }),
  })
}

async function decided(who: Person, instanceId: string, part?: string, outcome = 'approve') {
  const answer = await decision(who, instanceId, part, outcome)
  expect(answer.status, JSON.stringify(answer.body)).toBe(201)
  return answer.body as { seq: number; type: string }
}

async function inboxRow(who: Person, instanceId: string) {
  const page = await who.send('GET', '/api/v1/inbox/requests?tab=assigned&limit=100')
  return (page.items as Row[]).find(({ id }) => id === instanceId)
}

const states = (parts: readonly Part[]) => parts.map(({ key, state }) => `${key}: ${state}`)

const timersOf = async (instanceId: string) =>
  (
    await pool.query<{ kind: string; part: string; open: boolean; fired: boolean }>(
      `select kind, payload->>'part' as part, cancelled_at is null as open, fired_at is not null as fired
       from timers where instance_id = $1 and step = 'review' order by kind, part, fire_at`,
      [instanceId]
    )
  ).rows

const mailOf = async (instanceId: string, effect: string) =>
  (
    await pool.query<{ to: string; payload: Row }>(
      `select payload->>'to' as to, payload from outbox
       where instance_id = $1 and effect = $2 order by id`,
      [instanceId, effect]
    )
  ).rows

test('#317 S20 every part asks its own people, and the last part completes the step one time', async () => {
  const { lee, ana, kim, jo } = people
  const id = await submit(9000)
  const before = await requestOf(id)
  expect(states(before.parts)).toEqual(['legal: waiting', 'finance: waiting', 'it: waiting'])
  expect(before.parts.map(({ pending }) => pending)).toEqual([
    [lee.id, ana.id],
    [ana.id, kim.id],
    [jo.id],
  ])
  expect((await mailOf(id, 'send-assignment')).map(({ to }) => to).sort()).toEqual(
    [lee.id, ana.id, kim.id, jo.id].sort()
  )
  expect(await inboxRow(jo, id)).toMatchObject({ myParts: ['it'], canClaim: false })
  expect((await inboxRow(ana, id))?.myParts).toEqual(['legal', 'finance'])
  // A person in two parts says which one the decision is for.
  const unnamed = await decision(ana, id)
  expect(unnamed.status).toBe(409)
  expect(JSON.stringify(unnamed.body)).toMatch(/legal and finance; name the part/)
  await decided(jo, id)
  expect(await inboxRow(jo, id)).toBeUndefined()
  expect((await decision(jo, id)).status).not.toBe(201)
  await decided(ana, id, 'finance')
  await decided(ana, id, 'legal')
  expect(states((await requestOf(id)).parts)).toEqual([
    'legal: approved',
    'finance: waiting',
    'it: approved',
  ])
  expect((await decided(kim, id)).type).toBe('step.completed@1')
  const after = await requestOf(id)
  expect(after.status.currentStep).toBe('order')
  expect(states(after.parts)).toEqual(['legal: approved', 'finance: approved', 'it: approved'])
  const closings = await pool.query(
    `select 1 from events where payload->>'instanceId' = $1 and type = 'step.completed@1'`,
    [id]
  )
  expect(closings.rowCount).toBe(1)
})

test('#317 WF-2 a part whose condition is true asks nobody and names the condition', async () => {
  const { kim, lee, jo } = people
  const id = await submit(100)
  const { parts } = await requestOf(id)
  expect(states(parts)).toEqual(['legal: waiting', 'finance: skipped', 'it: waiting'])
  expect(parts[1]?.condition).toEqual({ '<=': [{ var: 'amount' }, 5000] })
  expect((await mailOf(id, 'send-assignment')).map(({ to }) => to)).not.toContain(kim.id)
  expect((await decision(kim, id)).status).not.toBe(201)
  await decided(lee, id)
  expect((await decided(jo, id)).type).toBe('step.completed@1')
})

test('#317 WF-6 I5 two parts that decide at the same time both count, and one of them closes', async () => {
  const { lee, jo } = people
  const id = await submit(100)
  const { version } = await requestOf(id)
  const send = (who: Person) =>
    who.tryTo('step.decided@1', { instanceId: id, version, outcome: 'approve', values: {} })
  const answers = await Promise.all([send(lee), send(jo)])
  expect(answers.map(({ status }) => status)).toEqual([201, 201])
  expect(answers.map(({ body }) => body.type).sort()).toEqual([
    'step.completed@1',
    'step.decided@1',
  ])
  expect((await requestOf(id)).status.currentStep).toBe('order')
})

test('#317 WF-3 a send back of one part moves the request at once and closes the others', async () => {
  const { lee, jo, sam } = people
  const id = await submit(100)
  await decided(lee, id)
  const { version } = await requestOf(id)
  await jo.act('step.sent-back@1', {
    instanceId: id,
    version,
    to: 'request',
    comment: 'Which model is it?',
  })
  const again = await requestOf(id, sam)
  expect(again.status.currentStep).toBe('request')
  expect((await timersOf(id)).filter(({ open, fired }) => open && !fired)).toEqual([])
  expect(await inboxRow(sam, id)).toBeDefined()
  expect(await inboxRow(jo, id)).toBeUndefined()
  // The next round asks every part again.
  await sam.act('instance.submitted@1', { instanceId: id, version: again.version, values: {} })
  expect(states((await requestOf(id)).parts)).toEqual([
    'legal: waiting',
    'finance: skipped',
    'it: waiting',
  ])
})

test('#317 I10 the part without people reaches the flow owner, and the other part goes on', async () => {
  const { lee, priya, jo } = people
  const id = await submit(100, 'gap')
  const { parts } = await requestOf(id)
  expect(parts.map(({ unroutable }) => unroutable ?? false)).toEqual([false, true])
  const alerts = await pool.query<{ to: string; parts: unknown }>(
    `select payload->>'to' as to, payload->'parts' as parts from outbox
     where instance_id = $1 and effect = 'send-unroutable'`,
    [id]
  )
  expect(alerts.rows).toEqual([{ to: priya.id, parts: ['it'] }])
  const queue = await priya.send('GET', '/api/v1/unroutable')
  expect(JSON.stringify(queue)).toContain(id)
  expect((await decided(lee, id)).type).toBe('step.decided@1')
  const { version } = await requestOf(id)
  await priya.act('task.reassigned@1', {
    instanceId: id,
    version,
    to: jo.id,
    part: 'it',
    reason: 'The IT office starts next week',
  })
  expect(JSON.stringify(await priya.send('GET', '/api/v1/unroutable'))).not.toContain(id)
  expect((await decided(jo, id)).type).toBe('step.completed@1')
})

test('#317 AS-7 an undo opens the part of the decision and leaves the others', async () => {
  const { lee, jo } = people
  const id = await submit(100)
  const legal = await decided(lee, id)
  const open = (rows: Awaited<ReturnType<typeof timersOf>>) =>
    rows.filter((timer) => timer.open).map(({ kind, part }) => `${kind} ${part}`)
  expect(new Set(open(await timersOf(id)))).toEqual(new Set(['escalation it', 'reminder it']))
  const undo = async (who: Person, eventId: number) => {
    const { version } = await requestOf(id)
    await who.act('event.undone@1', { instanceId: id, version, eventId, reason: 'Read it again' })
  }
  await undo(lee, legal.seq)
  expect(open(await timersOf(id))).toContain('reminder legal')
  expect(states((await requestOf(id)).parts)[0]).toBe('legal: waiting')
  await decided(lee, id)
  const closing = await decided(jo, id)
  await undo(jo, closing.seq)
  const { status, parts } = await requestOf(id)
  expect(status.currentStep).toBe('review')
  expect(states(parts)).toEqual(['legal: approved', 'finance: skipped', 'it: waiting'])
  expect(await inboxRow(lee, id)).toBeUndefined()
  expect(await inboxRow(jo, id)).toBeDefined()
})

test('#317 SE-3 SE-4 the timers of a part reach the people of that part', async () => {
  const { lee, ana, jo } = people
  const id = await submit(100)
  await fireDueTimers(pool, Date.now() + 31 * 60_000)
  const reminders = await mailOf(id, 'send-reminder')
  const told = reminders.map(({ to, payload }) => [payload.part, to])
  expect(told.sort(([a], [b]) => String(b).localeCompare(String(a)))).toEqual([
    ['legal', lee.id],
    ['legal', ana.id],
    ['it', jo.id],
  ])
  await decided(jo, id)
  // The part that approved keeps no reminder, the other one keeps its own.
  await fireDueTimers(pool, Date.now() + 62 * 60_000)
  const later = (await mailOf(id, 'send-reminder')).slice(reminders.length)
  expect(later.map(({ payload }) => payload.part)).toEqual(['legal', 'legal'])
  expect(await mailOf(id, 'send-escalation')).toEqual([])
})

test('#317 VT-13 an approval of many requests names the part, or says why it cannot', async () => {
  const { jo, ana } = people
  const small = await submit(100)
  const large = await submit(9000)
  const bulk = async (who: Person, instanceId: string) => {
    const answer = await who.send('POST', '/api/v1/bulk', {
      id: crypto.randomUUID(),
      requests: [instanceId],
      intent: { type: 'approve' },
    })
    return (answer.results as Row[])[0]
  }
  expect(await bulk(jo, small)).toMatchObject({ ok: true })
  expect(await bulk(ana, large)).toMatchObject({ ok: false })
  expect(states((await requestOf(large)).parts)[0]).toBe('legal: waiting')
})

test('#317 VT-2 the notification of one part says what the part did', async () => {
  const { sam, jo } = people
  const id = await submit(100)
  await decided(jo, id)
  const page = await sam.send('GET', '/api/v1/notifications?limit=50')
  const mine = (page.items as Row[]).filter((item) => (item.request as Row).id === id)
  expect(mine[0]).toMatchObject({ partLabel: 'IT', stepLabel: 'Reviews' })
})

test('#317 WF-6 the report shows the time of each part', async () => {
  const report = await people.priya.send('GET', '/api/v1/flows/purchase/performance')
  const step = (report.steps as ({ key: string; parts?: Row[] } & Row)[]).find(
    ({ key }) => key === 'review'
  )
  expect(step?.parts?.map(({ key }) => key)).toEqual(['legal', 'finance', 'it'])
})

test('#317 ID-5 I10 a member who leaves opens the seat of their part alone', async () => {
  const { kim, ana, lee, jo, priya } = people
  const id = await submit(9000)
  await decided(ana, id, 'finance')
  await decided(lee, id)
  await grant(priya.id, ['org.grants'], 'org')
  await priya.send('POST', `/api/v1/admin/users/${kim.id}/deprovision`, {})
  // Finance needs two people and has one left; IT decides as if nothing happened.
  const short = await requestOf(id)
  expect(short.parts.map(({ unroutable }) => unroutable ?? false)).toEqual([false, true, false])
  await decided(jo, id)
  const { version } = await requestOf(id)
  const seat = { instanceId: id, version, to: priya.id, part: 'finance', reason: 'Kim left' }
  await priya.act('task.reassigned@1', seat)
  expect((await decided(priya, id)).type).toBe('step.completed@1')
  expect((await requestOf(id)).status.currentStep).toBe('order')
})

test('#317 I4 a rebuild from the log gives the same rows', async () => {
  const rows = async () => ({
    tasks: (await pool.query('select * from tasks order by instance_id, step')).rows,
    timers: (await pool.query('select * from timers order by id')).rows,
    mail: (await pool.query('select seq, effect, payload from outbox order by seq, id')).rows,
  })
  const before = await rows()
  expect(before.tasks.length).toBeGreaterThan(8)
  await rebuild(pool)
  expect(await rows()).toEqual(before)
})
