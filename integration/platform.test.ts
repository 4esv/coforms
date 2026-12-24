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
