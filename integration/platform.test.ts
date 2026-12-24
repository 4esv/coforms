import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { createPool, rebuild } from '../server/db.js'
import { type Museum, openMuseum, type Visitor } from './museum.js'

// VT-1, VT-7, I4, I8, ADR 0026: the reads that a whole product needs, over the
// demo organization, through the real binary and PostgreSQL.

let museum: Museum
let arjun: Visitor
let owen: Visitor

let kofi: Visitor

beforeAll(async () => {
  museum = await openMuseum('platform')
  arjun = await museum.as('Arjun Pillai')
  owen = await museum.as('Owen Trask')

  kofi = await museum.as('Kofi Mensah')
}, 120_000)

afterAll(() => museum?.stop())

const trip = {
  destination: 'Leeds',
  purpose: 'Conference',
  leaves: '2027-02-01',
  returns: '2027-02-02',
  benefit: 'Two suppliers in one trip',
  transport: 120,
  lodging: 90,
  total: 240,
  paid_by: 'Museum card',
}

/** Send one travel request and give its id. */
async function travel(by: Visitor, values: object = {}): Promise<string> {
  const instanceId = randomUUID()
  const started = await by.act('instance.started@1', {
    flow: 'travel-request',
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
  const first = await arjun.get<View>(`/instances/${await travel(arjun)}`)
  const second = await arjun.get<View>(`/instances/${await travel(arjun, { destination: 'Hull' })}`)
  expect(first.number).toMatch(/^REQ-\d{4}$/)
  expect(Number(second.number.slice(4))).toBe(Number(first.number.slice(4)) + 1)
  expect(second.subject).toBe('Hull, 2027-02-01')

  const { number, instanceId } = second
  for (const path of ['', '/timeline', '/comments', '/readers', '/mail', '/pdf']) {
    const answer = await arjun.call('GET', `/instances/${number.toLowerCase()}${path}`)
    expect(answer.status, path).toBe(200)
  }
  expect((await arjun.get<View>(`/instances/${number}`)).instanceId).toBe(instanceId)
  expect((await arjun.get<unknown[]>(`/log?instance=${number}`)).length).toBeGreaterThan(1)
  // The number opens nothing that the id does not (I8).
  expect((await kofi.call('GET', `/instances/${number}`)).status).toBe(403)
  expect((await kofi.call('GET', `/instances/${instanceId}`)).status).toBe(403)
  expect((await kofi.call('GET', '/instances/REQ-999999')).status).toBe(404)

  // A write names the request by its number, and the log holds the id.
  const claimed = await owen.act('step.claimed@1', { instanceId: number, expectedVersion: 1 })
  expect(claimed.status, JSON.stringify(claimed.body)).toBe(201)
  expect(claimed.body).toMatchObject({ payload: { instanceId } })
  const inbox = await owen.get<View[]>('/inbox?tab=my')
  expect(inbox.find((item) => item.instanceId === instanceId)).toMatchObject({
    number,
    subject: 'Hull, 2027-02-01',
  })
  const list = await arjun.get<{ items: Row[] }>('/instances?q=hull')
  expect(list.items.map((row) => row.id)).toEqual([instanceId])
  expect((await arjun.get<{ items: Row[] }>(`/instances?q=${number}`)).items).toHaveLength(1)
})

test('I4 a rebuild gives every request the number it had', async () => {
  const numbers = () =>
    museum.sql('select instance_id, number, seq from request_numbers order by number')
  const before = numbers()
  expect(before.length).toBeGreaterThan(50)
  const pool = createPool(museum.databaseUrl)
  try {
    await rebuild(pool)
  } finally {
    await pool.end()
  }
  expect(numbers()).toEqual(before)
  // The migration of a store that already has a history counts in the same way.
  expect(
    museum.sql(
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
  const id = await travel(arjun, { destination: 'Zanzibar' })
  const mine = await arjun.get<Found>('/search?q=zanzi')
  expect(mine.requests.map((row) => row.id)).toEqual([id])
  const { number } = mine.requests[0] as Row
  for (const q of ['zanzibar arjun', number, number.slice(4), `%23${number.slice(4)}`]) {
    const found = await owen.get<Found>(`/search?q=${q}`)
    expect(found.requests[0]?.id, q).toBe(id)
  }
  // Kofi reads neither, and nothing in the answer differs from a text that nobody wrote.
  for (const q of ['zanzibar', number]) {
    expect(await kofi.get(`/search?q=${q}`)).toEqual({ q, requests: [], forms: [], people: [] })
  }
  const forms = await kofi.get<Found>('/search?q=travel&kinds=forms')
  expect(forms).toMatchObject({ requests: [], people: [] })
  expect(forms.forms).toEqual([{ slug: 'travel-request', title: 'Travel request', mayStart: true }])
  // Only a reader of the directory finds people (ID-6).
  expect((await kofi.get<Found>('/search?q=arjun')).people).toEqual([])
  const admin = await museum.as('admin@demo.local')
  expect((await admin.get<Found>('/search?q=pil arj')).people).toMatchObject([
    { displayName: 'Arjun Pillai' },
  ])
  expect(await admin.get('/search?q=%20')).toEqual({ q: ' ', requests: [], forms: [], people: [] })
  for (const path of ['/search?q=a&kinds=secrets', '/search?q=a&limit=9']) {
    expect((await kofi.call('GET', path)).status, path).toBe(400)
  }
})

test('VT-10 a search over 5,000 submissions takes less than 50 ms', async () => {
  const id = await travel(arjun, { destination: 'Aberdeen' })
  museum.sql(`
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
  await owen.get('/search?q=aberdeen')
  const times: number[] = []
  // Owen may read all of them; Kofi may read none, so the engine refuses each one.
  for (const [reader, q] of [
    ...['aberdeen', 'arjun aberdeen', 'REQ-904000', 'nothing like it', 'a'].map((q) => [owen, q]),
    [kofi, 'aberdeen'],
  ] as [Visitor, string][]) {
    for (let round = 0; round < 5; round += 1) {
      const before = performance.now()
      const found = await reader.get<Found>(`/search?q=${encodeURIComponent(q)}`)
      times.push(performance.now() - before)
      expect(found.requests.length).toBeLessThanOrEqual(8)
    }
  }
  times.sort((a, b) => a - b)
  console.info(`search: median ${times[15]?.toFixed(1)} ms, slowest ${times[29]?.toFixed(1)} ms`)
  expect(times[15]).toBeLessThan(50)
  museum.sql(`delete from tasks where instance_id like 'bulk-%';
    delete from instances where id like 'bulk-%';
    delete from request_numbers where instance_id like 'bulk-%'`)
  expect((await owen.get<Found>('/search?q=REQ-904000')).requests).toEqual([])
})
