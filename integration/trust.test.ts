import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { parse } from 'yaml'
import type { FileValue } from '../engine/files.js'
import type { AccessCheck, InstanceView } from '../interface/client/client.js'
import { createPool, rebuild } from '../server/db.js'
import { readRequests } from '../server/requests.js'
import { queryDatabase } from './config.js'
import { type Demo, type DemoPerson, startDemo } from './demo.js'

// I2, I8, AC-1, VT-13, ID-5, ADR 0012, ADR 0029, ADR 0031: what every route
// asks before it answers, from the contract, and what one bad part of a request
// may not do to the rest. A demo needs no identity provider.

let demo: Demo

beforeAll(async () => {
  demo = await startDemo('trust', ['--files-max-megabytes', '1', '--files-daily-megabytes', '1'])
}, 120_000)

afterAll(() => demo?.stop())

/** Every operation of the contract with its method and a path that names nothing. */
const OPERATIONS = (() => {
  const contract = parse(
    readFileSync(join(import.meta.dirname, '..', 'api', 'openapi.yaml'), 'utf8')
  ) as { paths: Record<string, Record<string, { operationId?: string }>> }
  return Object.entries(contract.paths).flatMap(([path, methods]) =>
    Object.entries(methods).flatMap(([method, { operationId }]) =>
      operationId === undefined
        ? []
        : [
            {
              operationId,
              method: method.toUpperCase(),
              path: path.replace(/\{\w+\}/g, 'nothing'),
            },
          ]
    )
  )
})()

/** What a person without a session needs to get one; the channel is no request (RT-1). */
const OPEN = /^\/api\/v1\/(auth\/|realtime$)/

test('I8 ID-5 no operation of the contract answers a person without a session', async () => {
  const guarded = OPERATIONS.filter(({ path }) => !OPEN.test(path))
  expect(guarded.length).toBeGreaterThan(60)
  const open: string[] = []
  for (const { operationId, method, path } of guarded) {
    const body = method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }
    const answer = await fetch(`${demo.origin}${path}`, { method, ...body })
    if (answer.status !== 401) open.push(`${operationId} ${answer.status}`)
  }
  expect(open).toEqual([])
})

test('ADR 0012 no operation changes anything for a cookie without its CSRF token', async () => {
  const eric = await demo.person('Eric Halvorsen')
  const changing = OPERATIONS.filter(({ method, path }) => method !== 'GET' && !OPEN.test(path))
  expect(changing.length).toBeGreaterThan(15)
  const open: string[] = []
  for (const { operationId, method, path } of changing) {
    const answer = await fetch(`${demo.origin}${path}`, {
      method,
      headers: { cookie: eric.cookie, 'content-type': 'application/json' },
      ...(method === 'DELETE' ? {} : { body: '{}' }),
    })
    const { error } = (await answer.json()) as { error?: string }
    if (answer.status !== 403 || !error?.includes('CSRF')) {
      open.push(`${operationId} ${answer.status}`)
    }
  }
  expect(open).toEqual([])
})

test('VT-13 I2 a request that cannot be read stops none of the others in a bulk action', async () => {
  const james = await demo.person('James Caldwell')
  const { items } = await james.get<{ items: { id: string }[] }>(
    '/inbox/requests?tab=available&limit=2'
  )
  const [first, second] = items.map(({ id }) => id)
  const answer = await james.send('POST', '/bulk', {
    id: randomUUID(),
    requests: [first, 'a\u0000b', second],
    intent: { type: 'claim' },
  })
  expect(answer.status).toBe(200)
  expect(await answer.json()).toMatchObject({
    applied: 2,
    refused: 1,
    results: [{ ok: true }, { ok: false, status: 400 }, { ok: true }],
  })
})

test('AC-1 I8 a form that a person has no right on is not there in the check of their access', async () => {
  const [eric, monica] = [await demo.person('Eric Halvorsen'), await demo.person('Monica Alvarez')]
  const made = await eric.send('POST', '/flows', { slug: 'quiet-inquiry', title: 'Quiet inquiry' })
  expect(made.status, await made.clone().text()).toBe(201)
  const known = await monica.read('/admin/access?person=me&flow=quiet-inquiry')
  const unknown = await monica.read('/admin/access?person=me&flow=no-such-form')
  expect([known.status, await known.json()]).toEqual([unknown.status, await unknown.json()])
  expect(known.status).toBe(404)
  // An administrator asks about anybody, and she about a form that she can start.
  const hers = await eric.get<AccessCheck>(`/admin/access?person=${monica.id}&flow=quiet-inquiry`)
  expect(hers.abilities.every(({ allowed }) => !allowed)).toBe(true)
  await monica.get('/admin/access?person=me&flow=purchase-requisition')
})

async function draftOf(person: DemoPerson): Promise<string> {
  const instanceId = randomUUID()
  const started = await person.post('instance.started@1', {
    flow: 'purchase-requisition',
    instanceId,
    values: { fund_type: '', sourcing: '', total: 0 },
  })
  expect(started.status, await started.clone().text()).toBe(201)
  return instanceId
}

const upload = (person: DemoPerson, id: string, size: number) =>
  person.upload(
    `/instances/${id}/files/quotations?name=a.pdf`,
    Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(size, 32)])
  )

test('ADR 0031 one person does not fill the disk with drafts, also with uploads at once', async () => {
  const diane = await demo.person('Diane Kaplan')
  const drafts = [await draftOf(diane), await draftOf(diane), await draftOf(diane)]
  const answers = await Promise.all(drafts.map((id) => upload(diane, id, 400 * 1024)))
  expect(answers.map(({ status }) => status).sort()).toEqual([201, 201, 429])
  // The limit is hers and nobody else's.
  const monica = await demo.person('Monica Alvarez')
  expect((await upload(monica, await draftOf(monica), 400 * 1024)).status).toBe(201)
})

test('FM-8 ADR 0031 a content that somebody changed in the store opens for nobody', async () => {
  const priya = await demo.person('Priya Natarajan')
  const id = await draftOf(priya)
  const file = (await (await upload(priya, id, 10)).json()) as FileValue
  await priya.post('draft.edited@1', { instanceId: id, values: { quotations: file } })
  const path = `/instances/${id}/files/quotations`
  expect((await priya.read(path)).status).toBe(200)
  queryDatabase(
    demo.databaseUrl,
    `update file_contents set bytes = '%PDF-forged'::bytea where id = '${file.id}'`
  )
  const answer = await priya.read(path)
  expect(answer.status).toBe(500)
  expect(await answer.json()).toMatchObject({ code: 'file-damaged' })
  expect((await priya.get<InstanceView>(`/instances/${id}`)).values.quotations).toEqual(file)
})

test('ADR 0026 I4 a start of the version before gets its number, in the order of the log', async () => {
  const priya = await demo.person('Priya Natarajan')
  const pool = createPool(demo.databaseUrl)
  const numbers = () =>
    queryDatabase(demo.databaseUrl, 'select instance_id, number from request_numbers order by 2')
  try {
    // During an upgrade a server that knows no numbers still starts requests.
    const missed = [await draftOf(priya), await draftOf(priya)]
    const before = numbers()
    queryDatabase(
      demo.databaseUrl,
      `delete from request_numbers where instance_id in ('${missed.join("','")}')`
    )
    await draftOf(priya)
    expect(numbers().slice(0, -1)).toEqual(before)
    // The next read finds one that nothing followed yet.
    const last = await draftOf(priya)
    const held = numbers()
    queryDatabase(demo.databaseUrl, `delete from request_numbers where instance_id = '${last}'`)
    expect((await readRequests(pool)).get(last)?.number).toMatch(/^REQ-\d+$/)
    expect(numbers()).toEqual(held)
    await rebuild(pool)
    expect(numbers()).toEqual(held)
  } finally {
    await pool.end()
  }
})

test('I3 a message that is on its way is not queued a second time', async () => {
  const eric = await demo.person('Eric Halvorsen')
  const [row = ''] = queryDatabase(
    demo.databaseUrl,
    `update outbox set status = 'sending' where id = (
       select id from outbox where effect = 'send-assignment' limit 1)
     returning instance_id || ' ' || id`
  )
  const [instance, message] = row.split(' ')
  const again = await eric.send(
    'POST',
    `/instances/${instance}/mail/${encodeURIComponent(message ?? '')}/resend`
  )
  expect(again.status, await again.clone().text()).toBe(404)
  const status = `select status from outbox where id = '${message}'`
  expect(queryDatabase(demo.databaseUrl, status)).toEqual(['sending'])
})
