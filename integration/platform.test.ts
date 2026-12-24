import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { WebSocket } from 'ws'
import { defaultConfig } from '../server/config.js'
import { createPool, rebuild } from '../server/db.js'
import { startWorker } from '../server/worker.js'
import { type Museum, openMuseum, type Visitor } from './museum.js'

// VT-1, VT-7, I4, I8, ADR 0026: the reads that a whole product needs, over the
// demo organization, through the real binary and PostgreSQL.

let demo: Museum
let christopher: Visitor
let rajesh: Visitor

let sarah: Visitor

beforeAll(async () => {
  demo = await openMuseum('platform')
  christopher = await demo.as('Christopher Dunn')
  rajesh = await demo.as('Rajesh Iyer')

  sarah = await demo.as('Sarah Lindholm')
}, 120_000)

afterAll(() => demo?.stop())

const trip = {
  trip: 'Regional teaching conference',
  department: 'Electrical Engineering',
  destination: 'Leeds',
  region: 'In state',
  departs: '2027-02-01',
  returns: '2027-02-02',
  purpose: 'Present the results of the new laboratory course',
  airfare: 120,
  lodging: 90,
  meals: 30,
  registration: 0,
  total: 240,
  payment: 'Reimbursement',
  fund_type: 'Department operating budget',
  cost_center: '4120-01',
}

/** Send one travel request and give its id. */
async function travel(by: Visitor, values: object = {}): Promise<string> {
  const instanceId = randomUUID()
  const started = await by.act('instance.started@1', {
    flow: 'travel-authorization',
    instanceId,
    values: { ...trip, ...values },
  })
  expect(started.status, JSON.stringify(started.body)).toBe(201)
  const sent = await by.act('instance.submitted@1', { instanceId, version: 0, values: {} })
  expect(sent.status, JSON.stringify(sent.body)).toBe(201)
  return instanceId
}

type Row = { id: string; number: string; subject: string }
type View = { instanceId: string; number: string; subject: string; version: number }

test('ADR 0026 a request has the next number and a subject, and the number works as its id', async () => {
  const first = await christopher.get<View>(`/instances/${await travel(christopher)}`)
  const second = await christopher.get<View>(
    `/instances/${await travel(christopher, { trip: 'Hull' })}`
  )
  expect(first.number).toMatch(/^REQ-\d{4}$/)
  expect(Number(second.number.slice(4))).toBe(Number(first.number.slice(4)) + 1)
  expect(second.subject).toBe('Travel: Hull, Leeds')

  const { number, instanceId } = second
  for (const path of ['', '/timeline', '/comments', '/readers', '/mail', '/pdf']) {
    const answer = await christopher.call('GET', `/instances/${number.toLowerCase()}${path}`)
    expect(answer.status, path).toBe(200)
  }
  expect((await christopher.get<View>(`/instances/${number}`)).instanceId).toBe(instanceId)
  expect((await christopher.get<unknown[]>(`/log?instance=${number}`)).length).toBeGreaterThan(1)
  // Anybody can guess a number, so one that is not theirs looks like one that nobody has (I8).
  expect((await sarah.call('GET', `/instances/${instanceId}`)).status).toBe(403)
  const asked = async (guess: string) => {
    const { status, body } = await sarah.call('GET', `/instances/${guess}`)
    const written = await sarah.act('task.reminded@1', { instanceId: guess })
    return JSON.stringify([status, body, written]).replaceAll(guess, 'REQ')
  }
  expect(await asked(number)).toBe(await asked('REQ-999999'))
  expect(await asked(number)).toContain('404')

  // A write names the request by its number, and the log holds the id.
  const claimed = await rajesh.act('step.claimed@1', { instanceId: number, expectedVersion: 1 })
  expect(claimed.status, JSON.stringify(claimed.body)).toBe(201)
  expect(claimed.body).toMatchObject({ payload: { instanceId } })
  const inbox = await rajesh.get<View[]>('/inbox?tab=my')
  expect(inbox.find((item) => item.instanceId === instanceId)).toMatchObject({
    number,
    subject: 'Travel: Hull, Leeds',
  })
  const list = await christopher.get<{ items: Row[] }>('/instances?q=hull')
  expect(list.items.map((row) => row.id)).toEqual([instanceId])
  expect((await christopher.get<{ items: Row[] }>(`/instances?q=${number}`)).items).toHaveLength(1)
})

test('I4 a rebuild gives every request the number it had', async () => {
  const numbers = () =>
    demo.sql('select instance_id, number, seq from request_numbers order by number')
  const before = numbers()
  expect(before.length).toBeGreaterThan(50)
  const pool = createPool(demo.databaseUrl)
  try {
    await rebuild(pool)
  } finally {
    await pool.end()
  }
  expect(numbers()).toEqual(before)
  // The migration of a store that already has a history counts in the same way.
  expect(
    demo.sql(
      `select id, 1000 + row_number() over (order by seq), seq from (
         select payload->>'instanceId' as id, min(seq) as seq from events
         where type = 'instance.started@1' group by 1) s order by 2`
    )
  ).toEqual(before)
})

type Found = {
  requests: (Row & { requester: { displayName: string } })[]
  forms: { slug: string; mayStart: boolean }[]
  people: { displayName: string }[]
}

test('VT-10 I8 a search finds what the reader may read and says nothing of the rest', async () => {
  const id = await travel(christopher, { trip: 'Zanzibar' })
  const mine = await christopher.get<Found>('/search?q=zanzi')
  expect(mine.requests.map((row) => row.id)).toEqual([id])
  const { number } = mine.requests[0] as Row
  for (const q of ['zanzibar christopher', number, number.slice(4), `%23${number.slice(4)}`]) {
    const found = await rajesh.get<Found>(`/search?q=${q}`)
    expect(found.requests[0]?.id, q).toBe(id)
  }
  // Sarah reads neither, and nothing in the answer differs from a text that nobody wrote.
  for (const q of ['zanzibar', number]) {
    expect(await sarah.get(`/search?q=${q}`)).toEqual({ q, requests: [], forms: [], people: [] })
  }
  const forms = await sarah.get<Found>('/search?q=travel&kinds=forms')
  expect(forms).toMatchObject({ requests: [], people: [] })
  expect(forms.forms).toEqual([
    { slug: 'travel-authorization', title: 'Travel request', mayStart: true },
  ])
  // Only a reader of the directory finds people (ID-6).
  expect((await sarah.get<Found>('/search?q=christopher')).people).toEqual([])
  const admin = await demo.as('admin@demo.local')
  expect((await admin.get<Found>('/search?q=dun chris')).people).toMatchObject([
    { displayName: 'Christopher Dunn' },
  ])
  expect(await admin.get('/search?q=%20')).toEqual({ q: ' ', requests: [], forms: [], people: [] })
  for (const path of ['/search?q=a&kinds=secrets', '/search?q=a&limit=9']) {
    expect((await sarah.call('GET', path)).status, path).toBe(400)
  }
})

test('VT-10 a search over 5,000 submissions takes less than 50 ms', async () => {
  const id = await travel(christopher, { trip: 'Aberdeen' })
  demo.sql(`
    insert into events (operation_id, type, at, actor, payload)
      select n || '-' || e.operation_id, e.type, e.at, e.actor,
             e.payload || jsonb_build_object('instanceId', 'bulk-' || n)
      from events e, generate_series(1, 5000) n
      where e.payload->>'instanceId' = '${id}' order by n, e.seq;
    insert into instances select (jsonb_populate_record(i, jsonb_build_object('id', 'bulk-' || n))).*
      from instances i, generate_series(1, 5000) n where i.id = '${id}';
    insert into tasks select (jsonb_populate_record(t,
        jsonb_build_object('id', 'bulk-' || n || t.step, 'instance_id', 'bulk-' || n))).*
      from tasks t, generate_series(1, 5000) n where t.instance_id = '${id}';
    insert into request_numbers select 'bulk-' || n, 900000 + n, 0 from generate_series(1, 5000) n;
    analyze`)
  await rajesh.get('/search?q=aberdeen')
  // Rajesh may read all of them; Sarah may read none, so the engine refuses each one.
  // The fastest of five runs is the cost of the search. The rest is the load of
  // the machine, which other suites share.
  for (const [reader, q] of [
    ...['aberdeen', 'christopher aberdeen', 'REQ-904000', 'nothing like it', 'a'].map((q) => [
      rajesh,
      q,
    ]),
    [sarah, 'aberdeen'],
  ] as [Visitor, string][]) {
    const times: number[] = []
    for (let round = 0; round < 5; round += 1) {
      const before = performance.now()
      const found = await reader.get<Found>(`/search?q=${encodeURIComponent(q)}`)
      times.push(performance.now() - before)
      expect(found.requests.length).toBeLessThanOrEqual(8)
    }
    expect(Math.min(...times), q).toBeLessThan(50)
  }
  demo.sql(`delete from tasks where instance_id like 'bulk-%';
    delete from instances where id like 'bulk-%';
    delete from request_numbers where instance_id like 'bulk-%'`)
  expect((await rajesh.get<Found>('/search?q=REQ-904000')).requests).toEqual([])
})

type Notice = {
  id: string
  seq: number
  kind: string
  read: boolean
  request: { id: string; number: string; subject: string }
  actor?: { displayName: string }
  comment?: string
}
type Notices = { items: Notice[]; unread: number; nextBefore?: number }

const notices = (reader: Visitor, query = '') => reader.get<Notices>(`/notifications${query}`)

test('VT-11 I8 a person is told what concerns them, and reads it once', async () => {
  const id = await travel(christopher, { trip: 'Tromso' })
  const about = async (reader: Visitor) =>
    (await notices(reader, '?limit=100')).items.filter((one) => one.request.id === id)
  expect(await about(rajesh)).toMatchObject([
    {
      kind: 'assigned',
      read: false,
      request: { subject: 'Travel: Tromso, Leeds' },
      actor: { displayName: 'Christopher Dunn' },
    },
  ])
  expect(await about(christopher)).toEqual([])
  expect(await about(sarah)).toEqual([])

  const { version } = await rajesh.get<View>(`/instances/${id}`)
  await rajesh.act('step.claimed@1', { instanceId: id, expectedVersion: version })
  const said = await rajesh.act('comment.added@1', {
    instanceId: id,
    text: 'Which hotel?',
    mentions: [christopher.id],
  })
  expect(said.status, JSON.stringify(said.body)).toBe(201)
  const back = await rajesh.act('step.sent-back@1', {
    instanceId: id,
    version: version + 1,
    to: 'request',
    comment: 'Add the hotel',
  })
  expect(back.status, JSON.stringify(back.body)).toBe(201)
  expect((await about(christopher)).map(({ kind, comment }) => [kind, comment])).toEqual([
    ['returned', 'Add the hotel'],
    ['mentioned', 'Which hotel?'],
  ])
  // It is a private draft again, so Rajesh reads nothing about it (VT-4, I8).
  expect(await about(rajesh)).toEqual([])

  const before = await notices(christopher, '?unread=1')
  const [newest] = before.items
  const one = await christopher.call<{ unread: number }>('POST', '/notifications/read', {
    ids: [newest?.id, 'somebody-elses'],
  })
  expect(one).toEqual({ status: 200, body: { unread: before.unread - 1 } })
  expect((await about(christopher))[0]).toMatchObject({ id: newest?.id, read: true })
  await christopher.call('POST', '/notifications/read', { through: Number.MAX_SAFE_INTEGER })
  expect(await christopher.get('/notifications/count')).toEqual({ unread: 0 })
  expect((await notices(christopher, '?unread=1')).items).toEqual([])
  // The mark did not run ahead of the log: the next thing is news.
  await travel(christopher)
  expect((await rajesh.get<{ unread: number }>('/notifications/count')).unread).toBeGreaterThan(0)
})

test('VT-11 the list has pages, and a kind narrows it', async () => {
  const all = (await notices(rajesh, '?limit=100')).items
  const seen: string[] = []
  for (let before: number | undefined, turn = 0; turn < 40; turn += 1) {
    const page = await notices(rajesh, `?limit=5${before === undefined ? '' : `&before=${before}`}`)
    seen.push(...page.items.map((one) => one.id))
    before = page.nextBefore
    if (before === undefined) break
  }
  expect(seen.slice(0, all.length)).toEqual(all.map((one) => one.id))
  expect(new Set(seen).size).toBe(seen.length)
  const assigned = (await notices(rajesh, '?kind=assigned')).items
  expect(new Set(assigned.map((one) => one.kind))).toEqual(new Set(['assigned']))
  expect((await rajesh.call('GET', '/notifications?kind=gossip')).status).toBe(400)
})

test('VT-11 RT-1 an open page of that person hears of it at once, and nobody else does', async () => {
  const listen = async (reader: Visitor) => {
    const heard: Record<string, unknown>[] = []
    const socket = new WebSocket(`${demo.origin.replace('http', 'ws')}/api/v1/realtime`, {
      headers: { authorization: `Bearer ${reader.token}` },
    })
    socket.on('message', (data) => heard.push(JSON.parse(String(data))))
    await new Promise((resolve) => socket.once('open', resolve))
    socket.send(JSON.stringify({ type: 'hello', protocol: 1 }))
    socket.send(JSON.stringify({ type: 'subscribe', person: 'me' }))
    socket.send(JSON.stringify({ type: 'subscribe', person: rajesh.id }))
    await expect.poll(() => heard.some((message) => message.type === 'refused')).toBe(true)
    expect(heard).toContainEqual(expect.objectContaining({ type: 'subscribed', person: 'me' }))
    return { heard, close: () => socket.close() }
  }
  const [his, hers] = [await listen(rajesh), await listen(sarah)]
  await travel(christopher)
  const changed = (heard: readonly Record<string, unknown>[]) =>
    heard.filter((message) => message.type === 'changed')
  await expect
    .poll(() => changed(his.heard))
    .toMatchObject([{ person: 'me', eventType: 'inbox.changed' }])
  await rajesh.call('POST', '/notifications/read', { through: 0 })
  await expect.poll(() => changed(his.heard).at(-1)?.eventType).toBe('notifications.read')
  expect(changed(hers.heard)).toEqual([])
  his.close()
  hers.close()
})

test('VT-11 I14 SE-1 a person chooses how to hear of each kind, and the worker obeys', async () => {
  type Preferences = { notifications: { kind: string; inApp: boolean; email: boolean }[] }
  const put = (body: object) => rajesh.call<Preferences>('PUT', '/me/preferences', body)
  const kind = (body: Preferences, name: string) =>
    body.notifications.find((entry) => entry.kind === name)
  expect(kind(await rajesh.get('/me/preferences'), 'assigned')).toMatchObject({
    inApp: true,
    email: true,
  })
  for (const notifications of [
    [{ kind: 'gossip', email: false }],
    [{ kind: 'unroutable', inApp: false }],
    [{ kind: 'assigned', email: 'no' }],
  ]) {
    expect((await put({ notifications })).status, JSON.stringify(notifications)).toBe(400)
  }
  const saved = await put({ notifications: [{ kind: 'assigned', email: false }] })
  expect(kind(saved.body, 'assigned')).toMatchObject({ inApp: true, email: false })
  expect(kind(saved.body, 'completed')).toMatchObject({ email: true, emailAvailable: true })
  expect(kind(await christopher.get('/me/preferences'), 'assigned')).toMatchObject({ email: true })

  const id = await travel(christopher)
  const status = () => demo.sql(`select status from outbox where instance_id = '${id}'`)
  expect(status()).toEqual(['queued'])
  const config = defaultConfig
  const worker = startWorker({
    ...config,
    databaseUrl: demo.databaseUrl,
    directory: { ...config.directory, syncSeconds: 0 },
    // Nothing listens here: a message that is tried fails, and this one is not tried.
    mail: { ...config.mail, smtpUrl: 'smtp://127.0.0.1:1' },
  })
  await expect.poll(status, { timeout: 20_000 }).toEqual(['suppressed'])
  await worker.stop()
  expect((await notices(rajesh)).items[0]?.request.id).toBe(id)

  await put({ notifications: [{ kind: 'assigned', inApp: false }] })
  expect((await notices(rajesh)).items.every((one) => one.kind !== 'assigned')).toBe(true)
  await put({ notifications: [{ kind: 'assigned', inApp: true, email: true }] })
  expect((await notices(rajesh)).items[0]?.request.id).toBe(id)
})

type SavedView = { id: string; name: string; mine: boolean; team?: string; owner: { id: string } }

test('VT-12 I8 I14 a view is private until its owner shares it with a team', async () => {
  const susan = await demo.as('Susan Whitaker')
  const grace = await demo.as('Grace Adeleke')
  const views = (reader: Visitor) => reader.get<SavedView[]>('/views')
  const draft = {
    name: ' Late trips ',
    query: { state: 'overdue', flow: 'travel-authorization' },
    columns: ['number', 'subject'],
    sort: 'due',
    density: 'balanced',
  }
  const made = await susan.call<SavedView>('POST', '/views', draft)
  expect(made.status, JSON.stringify(made.body)).toBe(201)
  expect(made.body).toMatchObject({ ...draft, name: 'Late trips', mine: true })
  const path = `/views/${made.body.id}`
  expect(await views(susan)).toEqual([made.body])
  expect(await views(grace)).toEqual([])
  // A private view is not there for anybody else, also not for an administrator.
  const admin = await demo.as('admin@demo.local')
  for (const other of [grace, sarah, admin]) {
    expect((await other.call('PUT', path, draft)).status).toBe(404)
    expect((await other.call('DELETE', path)).status).toBe(404)
  }
  expect((await susan.call('PUT', path, { ...draft, team: 'facilities' })).status).toBe(403)
  expect((await susan.call('PUT', path, { ...draft, team: 'payables' })).status).toBe(200)
  expect(await views(grace)).toMatchObject([
    { name: 'Late trips', team: 'payables', mine: false, owner: { displayName: 'Susan Whitaker' } },
  ])
  expect(await views(sarah)).toEqual([])
  expect((await grace.call('PUT', path, draft)).status).toBe(403)
  expect((await sarah.call('DELETE', path)).status).toBe(404)
  for (const wrong of [
    { ...draft, name: '' },
    { ...draft, density: 'tiny' },
    { ...draft, query: { state: 'lost' } },
    { ...draft, query: { color: 'red' } },
    { ...draft, sort: 'smell' },
    { ...draft, columns: 'number' },
  ]) {
    expect((await susan.call('POST', '/views', wrong)).status, JSON.stringify(wrong)).toBe(400)
  }
  expect((await susan.call('DELETE', path)).status).toBe(204)
  expect(await views(grace)).toEqual([])
  expect((await susan.call('PUT', path, draft)).status).toBe(404)
  const changes = demo.sql(
    `select actor, payload->>'change' from events where type = 'config.view.changed@1' order by seq`
  )
  expect(changes).toEqual(['saved', 'saved', 'deleted'].map((what) => `${susan.id}\t${what}`))
})

type Bulk = {
  results: { request: string; number?: string; ok: boolean; status: number; error?: string }[]
  applied: number
  refused: number
}

test('VT-13 I1 I2 I8 each request of a bulk action is decided on its own', async () => {
  // The first one costs so much that it goes on to accounts payable.
  const dear = { airfare: 2500, total: 2620, itinerary: 'fares.pdf' }
  const [one, two, sent] = [
    await travel(christopher, dear),
    await travel(christopher),
    await travel(christopher),
  ]
  const his = await travel(sarah)
  const { number } = await christopher.get<View>(`/instances/${two}`)
  const events = (id: string) =>
    demo.sql(`select type from events where payload->>'instanceId' = '${id}' order by seq`)
  const bulk = async (by: Visitor, requests: string[], intent: object, more: object = {}) => {
    const body = { id: randomUUID(), requests, intent, ...more }
    const answer = await by.call<Bulk>('POST', '/bulk', body)
    expect(answer.status, JSON.stringify(answer.body)).toBe(200)
    return { body, ...answer.body }
  }
  const back = await rajesh.act('step.claimed@1', { instanceId: sent, expectedVersion: 1 })
  expect(back.status).toBe(201)
  const { seq } = back.body
  const approve = await bulk(rajesh, [one, number, his, 'REQ-999999', sent], { type: 'approve' })
  expect(approve.results.map(({ ok, status }) => [ok, status])).toEqual([
    [true, 201],
    [true, 201],
    [false, 404],
    [false, 404],
    [true, 201],
  ])
  expect(approve).toMatchObject({ applied: 3, refused: 2 })
  expect(approve.results[1]).toMatchObject({ request: number, number })
  // What Rajesh may not read and what nobody made give the same answer (I8).
  expect(approve.results[2]?.error).toBe(approve.results[3]?.error)
  for (const id of [one, two, sent]) {
    expect(events(id).slice(-2)).toEqual(['step.claimed@1', 'step.completed@1'])
  }

  // The same action again changes nothing (I1).
  const before = [one, two, sent].map(events)
  const again = await rajesh.call<Bulk>('POST', '/bulk', approve.body)
  expect(again.body).toMatchObject({ applied: 3, refused: 2 })
  expect([one, two, sent].map(events)).toEqual(before)

  // Accounts payable must fill in the approved amount. The approval is refused, and no claim is left behind (I2).
  const susan = await demo.as('Susan Whitaker')
  const refused = await bulk(susan, [one], { type: 'approve' })
  expect(refused.results[0], JSON.stringify(refused.results)).toMatchObject({
    ok: false,
    status: 409,
  })
  expect(events(one)).toEqual(before[0])

  // Somebody acted on it after the list was read (I5).
  const stale = await bulk(susan, [one], { type: 'claim' }, { seq: seq - 1 })
  expect(stale.results[0]).toMatchObject({ ok: false, status: 409 })
  expect((await bulk(susan, [one], { type: 'claim' })).applied).toBe(1)
  const reassign = { type: 'reassign', to: sarah.id, reason: 'On leave' }
  expect((await bulk(christopher, [one], reassign)).results[0]).toMatchObject({ status: 403 })
  expect((await bulk(await demo.as('admin@demo.local'), [one], reassign)).applied).toBe(1)
  // Sarah holds it now, so he gives it back and Susan cannot.
  expect((await bulk(susan, [one], { type: 'release' })).results[0]).toMatchObject({
    status: 403,
  })
  expect((await bulk(sarah, [one], { type: 'release' })).applied).toBe(1)

  for (const wrong of [
    { requests: [], intent: { type: 'claim' } },
    { requests: Array(101).fill(one), intent: { type: 'claim' } },
    { requests: [one], intent: { type: 'delete' } },
    { requests: [one], intent: { type: 'reassign' } },
  ]) {
    expect((await rajesh.call('POST', '/bulk', { id: 'x', ...wrong })).status).toBe(400)
  }
})

test('VT-13 the requester reminds the people that a request waits for, once in a while', async () => {
  const id = await travel(christopher, { trip: 'Oslo' })
  const remind = (by: Visitor) =>
    by.act('task.reminded@1', { instanceId: id, comment: 'The fare goes up on Friday' })
  expect((await remind(rajesh)).status).toBe(403)
  expect((await remind(christopher)).status).toBe(201)
  expect((await remind(christopher)).status).toBe(409)
  expect((await notices(rajesh)).items[0]).toMatchObject({
    kind: 'reminder',
    comment: 'The fare goes up on Friday',
    request: { id },
    actor: { displayName: 'Christopher Dunn' },
  })
  expect(
    demo.sql(`select count(*) from outbox where instance_id = '${id}' and effect = 'send-reminder'`)
  ).toEqual(['1'])
})

test('VT-7 FM-3 I8 the list sorts by every column and shows the answers of one form', async () => {
  type Listed = Row & {
    updatedAt: number
    dueAt?: number
    state: string
    revisions: number
    fields?: Record<string, unknown>
  }
  type Page = { items: Listed[]; total: number; seq: number; nextCursor?: string }
  const admin = await demo.as('admin@demo.local')
  const list = (query: string, reader = admin) => reader.get<Page>(`/instances?${query}`)
  const { total, seq } = await list('limit=1')
  expect(total).toBeGreaterThan(40)
  expect(seq).toBeGreaterThan(100)
  for (const sort of 'age submitted due number subject form requester state step assignee updated'
    .split(' ')
    .concat('field:total&flow=travel-authorization')) {
    for (const order of ['asc', 'desc']) {
      const all = await list(`sort=${sort}&order=${order}&limit=200`)
      const half = await list(`sort=${sort}&order=${order}&limit=7`)
      const next = await list(`sort=${sort}&order=${order}&limit=7&cursor=${half.nextCursor}`)
      const ids = [...half.items, ...next.items].map((item) => item.id)
      expect(ids, `${sort} ${order}`).toEqual(all.items.slice(0, 14).map((item) => item.id))
    }
  }
  const numbers = (await list('sort=number&limit=5')).items.map((item) =>
    Number(item.number.slice(4))
  )
  expect(numbers).toEqual([...numbers].sort((a, b) => b - a))

  const trips = await list(
    'flow=travel-authorization&fields=total,destination,payables_note,nothing&sort=field:total&order=desc&limit=200'
  )
  const totals = trips.items.map((item) => Number(item.fields?.total ?? 0))
  expect(totals).toEqual([...totals].sort((a, b) => b - a))
  expect(trips.items.every((item) => !('nothing' in (item.fields ?? {})))).toBe(true)
  const his = await list('flow=travel-authorization&fields=destination&limit=200', christopher)
  expect(his.items.length).toBeLessThan(trips.items.length)

  const states = await list('state=done,rejected&limit=200')
  expect(new Set(states.items.map((item) => item.state))).toEqual(new Set(['done']))
  const both =
    (await list('state=done&limit=1')).total + (await list('state=rejected&limit=1')).total
  expect(states.total).toBe(both)
  const mine = await list('assignee=me&limit=200', rajesh)
  const inbox = [
    ...(await rajesh.get<View[]>('/inbox?tab=my')),
    ...(await rajesh.get<View[]>('/inbox?tab=available')),
  ]
  expect(new Set(mine.items.map((item) => item.id))).toEqual(
    new Set(inbox.map((item) => item.instanceId))
  )
  expect((await list('assignee=unassigned&limit=200')).total).toBe(
    (await list('state=unclaimed&limit=1')).total
  )
  const today = new Date().toISOString().slice(0, 10)
  const fresh = await list(`updatedFrom=${today}&limit=200`)
  expect(fresh.total).toBeGreaterThan(0)
  expect(fresh.total).toBeLessThan(total)
  const due = await list(`dueTo=${today}&limit=200`)
  expect(due.items.every((item) => (item.dueAt ?? Infinity) <= Date.parse(today) + 864e5)).toBe(
    true
  )
  // Days of the reader, also as a distance from today.
  const zone = 'zone=America/New_York&limit=200'
  expect((await list(`submittedFrom=today-3650&${zone}`)).total).toBe(total)
  expect((await list(`submittedFrom=today%2B1&${zone}`)).total).toBe(0)
  const returned = await list(`returned=1&${zone}`)
  expect(returned.items.every((item) => item.revisions > 0)).toBe(true)
  for (const query of [
    'zone=Mars/Olympus',
    'returned=yes',
    'submittedTo=tomorrow',
    'sort=smell',
    'order=up',
    'state=done,lost',
    'fields=total',
    'sort=field:total',
    'dueFrom=soon',
    'dueFrom=2027-02-02&dueTo=2027-02-01',
  ]) {
    expect((await admin.call('GET', `/instances?${query}`)).status, query).toBe(400)
  }
  // The export takes the same filters.
  const csv = await admin.call<string>('GET', '/instances/export.csv?state=done,rejected')
  expect(csv.body.trim().split('\r\n')).toHaveLength(both + 1)
})

test('AC-3 AC-6 I8 the roles name who holds what and where', async () => {
  type Role = {
    key: string
    holders: {
      principal: { displayName: string; type: string }
      flowSlug?: string
      scopes: string[]
    }[]
  }
  expect((await rajesh.call('GET', '/admin/roles')).status).toBe(403)
  const admin = await demo.as('admin@demo.local')
  const roles = await admin.get<Role[]>('/admin/roles')
  const holders = (key: string) => roles.find((role) => role.key === key)?.holders ?? []
  expect(holders('administrator').map(({ principal }) => principal.displayName)).toContain(
    'Eric Halvorsen'
  )
  expect(holders('starter')).toContainEqual(
    expect.objectContaining({
      principal: expect.objectContaining({ displayName: 'Faculty and Staff', type: 'group' }),
      flowSlug: 'travel-authorization',
    })
  )
  expect(roles.at(-1)?.key).toBe('custom')
})

test('AC-6 I4 I14 the audit log says who did what on what, and what it was before', async () => {
  type Entry = {
    seq: number
    action: string
    kind: string
    actor?: { id: string; displayName: string }
    target: { type: string; label: string }
    before?: unknown
    after?: unknown
    changes?: { path: string }[]
  }
  type Page = { items: Entry[]; nextBefore?: number }
  const admin = await demo.as('admin@demo.local')
  const audit = (query: string) => admin.get<Page>(`/admin/audit?${query}`)
  for (const path of ['/admin/audit', '/admin/audit.csv']) {
    expect((await rajesh.call('GET', path)).status, path).toBe(403)
  }
  const resource = 'flow:system-access'
  const grant = { principal: sarah.id, resource }
  await admin.act('config.grant.changed@1', { ...grant, scopes: ['instance.read'] })
  await admin.act('config.grant.changed@1', { ...grant, scopes: ['flow.read'] })
  await admin.act('config.grant.changed@1', {
    ...grant,
    scopes: ['instance.read'],
    change: 'revoked',
  })
  const access = await audit(`type=config.grant.changed@1&actor=${admin.id}&limit=3`)
  expect(access.items).toMatchObject([
    {
      action: 'Revoked access',
      kind: 'people',
      target: { type: 'person', label: 'Sarah Lindholm' },
      before: ['instance.read', 'flow.read'],
      after: ['flow.read'],
    },
    { action: 'Granted access', before: ['instance.read'], after: ['instance.read', 'flow.read'] },
    { action: 'Granted access', after: ['instance.read'] },
  ])
  expect(access.items[2]?.before).toBeUndefined()

  const forms = await audit('kind=forms&target=travel-authorization&limit=200')
  expect(forms.items.some((entry) => (entry.changes?.length ?? 0) > 0)).toBe(true)
  expect(new Set(forms.items.map((entry) => entry.target.label))).toEqual(
    new Set(['Travel request'])
  )

  const { number } = await christopher.get<View>(`/instances/${await travel(christopher)}`)
  const history = await audit(`target=${number}`)
  expect(history.items.map((entry) => entry.action)).toEqual([
    'Submitted a request',
    'Started a request',
  ])
  expect((await audit('q=christopher%20dunn&limit=5')).items).toHaveLength(5)

  const first = await audit('limit=4')
  const second = await audit(`limit=4&before=${first.nextBefore}`)
  const all = await audit('limit=8')
  expect([...first.items, ...second.items]).toEqual(all.items)
  const csv = await admin.call<string>('GET', `/admin/audit.csv?target=${number}`)
  expect(csv.body.trim().split('\r\n')).toHaveLength(3)
  for (const query of ['kind=gossip', 'from=soon', 'limit=0', 'before=x']) {
    expect((await admin.call('GET', `/admin/audit?${query}`)).status, query).toBe(400)
  }
})
