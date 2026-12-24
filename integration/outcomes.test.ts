import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// S18, WF-2, WF-5, VT-3, VT-7, SE-2, I4, ADR 0018: an outcome ends a
// submission or names its next step, on the real server and PostgreSQL. The
// people and the work are the demo organization, on the demo directory, so the
// suite needs no identity provider.

const REPO = join(import.meta.dirname, '..')
const SLUG = 'purchase-requisition'
const databaseUrl = databaseUrlForRun(testDatabaseUrl())
const dir = mkdtempSync(join(tmpdir(), 'coforms-outcomes-'))
let origin = ''
let flags: readonly string[] = []
let service: CoformsProcess | undefined

type View = {
  readonly version: number
  readonly status: { readonly state: string; readonly result?: string; currentStep?: string }
  readonly ended?: Readonly<Record<string, unknown>>
  readonly transitions?: Readonly<Record<string, unknown>>
}
type Reader = { readonly id: string; readonly headers: Readonly<Record<string, string>> }

function coforms(...args: readonly string[]): void {
  const entry = join(REPO, 'cli', 'main.ts')
  const run = spawnSync(
    process.execPath,
    ['--experimental-strip-types', entry, ...args, ...flags],
    { cwd: REPO, encoding: 'utf8' }
  )
  expect(run.status, `${args.join(' ')}: ${run.stdout}${run.stderr}`).toBe(0)
}

beforeAll(async () => {
  origin = `http://127.0.0.1:${await freePort()}`
  flags = [
    ...['--config', join(dir, 'coforms.toml'), '--public-url', origin],
    ...['--database-url', databaseUrl, '--identity-provider', 'demo'],
  ]
  coforms('init', '--no-serve', '--admin-email', 'admin@demo.local')
  coforms('seed', 'demo', '--profile', 'organization')
  service = await startCoforms(['serve', ...flags], origin)
}, 120_000)

afterAll(async () => {
  await service?.stop()
  rmSync(dir, { recursive: true, force: true })
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
})

const one = (query: string): string => queryDatabase(databaseUrl, query)[0] ?? ''

/** Sign in as one person of the organization, by id or by name. */
async function as(person: string): Promise<Reader> {
  const id = one(
    `select id from demo_people where id = '${person}' or display_name = '${person}' limit 1`
  )
  const response = await fetch(`${origin}/api/v1/auth/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ principal: id }),
  })
  expect(response.status).toBe(200)
  const cookie = response.headers
    .getSetCookie()
    .map((entry) => entry.split(';')[0])
    .join('; ')
  const { csrfToken } = (await response.json()) as { csrfToken: string }
  return {
    id,
    headers: { cookie, origin, 'x-csrf-token': csrfToken, 'content-type': 'application/json' },
  }
}

async function get<T>(who: Reader, path: string): Promise<T> {
  const response = await fetch(`${origin}${path}`, { headers: who.headers })
  expect(response.status, path).toBe(200)
  return (await response.json()) as T
}

const read = (who: Reader, id: string) => get<View>(who, `/api/v1/instances/${id}`)

async function post(who: Reader, type: string, payload: Record<string, unknown>) {
  const response = await fetch(`${origin}/api/v1/operations`, {
    method: 'POST',
    headers: who.headers,
    body: JSON.stringify({ id: randomUUID(), type, at: Date.now(), actor: who.id, payload }),
  })
  const body = (await response.json()) as {
    seq: number
    type: string
    error?: string
    payload: Record<string, unknown>
  }
  return { status: response.status, body }
}

test('S18 a rejection ends the purchase at procurement, an undo opens it, and procurement can ask finance', async () => {
  const angela = await as('Angela Whitfield')
  const instanceId = one(
    `select i.id from instances i join tasks t on t.instance_id = i.id and t.step = i.current_step
     where i.flow_slug = '${SLUG}' and i.current_step = 'procurement_review' and not i.done
       and i.holder is null and (i.values->>'total')::numeric <= 10000
     order by (i.holder = '${angela.id}') desc nulls last limit 1`
  )
  const starter = await as(one(`select starter from instances where id = '${instanceId}'`))
  let view = await read(angela, instanceId)
  if (one(`select coalesce(holder, '') from instances where id = '${instanceId}'`) === '') {
    const claim = { instanceId, expectedVersion: view.version }
    expect((await post(angela, 'step.claimed@1', claim)).status).toBe(201)
    view = await read(angela, instanceId)
  }
  expect(view.transitions).toEqual({
    reject: { end: 'rejected', comment: 'required' },
    escalate: { to: 'finance_approval', comment: 'required' },
  })
  const before = await get<{ counts: { rejected: number; done: number } }>(
    angela,
    `/api/v1/instances?flow=${SLUG}`
  )

  const values = { commodity_code: '1200 Laboratory supplies' }
  const choose = async (outcome: string, comment?: string) => {
    const { version } = await read(angela, instanceId)
    const intent = { instanceId, version, outcome, values, comment }
    return post(angela, 'step.completed@1', intent)
  }
  const bare = await choose('reject')
  expect(bare.status).toBe(409)
  expect(bare.body.error).toContain('needs a comment')
  const rejected = await choose('reject', 'The budget is spent')
  expect(rejected.status).toBe(201)
  expect(rejected.body.payload).toMatchObject({ done: true, result: 'rejected' })

  const seen = await read(starter, instanceId)
  expect(seen.status).toMatchObject({ state: 'done', result: 'rejected' })
  expect(seen.ended).toMatchObject({
    result: 'rejected',
    step: 'procurement_review',
    by: angela.id,
    comment: 'The budget is spent',
  })
  const list = await get<{
    items: readonly { id: string; result?: string }[]
    counts: { rejected: number; done: number }
  }>(angela, `/api/v1/instances?flow=${SLUG}&state=rejected`)
  expect(list.items.find((item) => item.id === instanceId)?.result).toBe('rejected')
  expect(list.counts.rejected).toBe(before.counts.rejected + 1)
  expect(list.counts.done).toBe(before.counts.done)
  const mail = `select payload->>'to' from outbox where instance_id = '${instanceId}' and effect = 'send-ended'`
  expect(queryDatabase(databaseUrl, mail)).toEqual([starter.id])
  const open = `select count(*) from timers where instance_id = '${instanceId}' and fired_at is null and cancelled_at is null`
  expect(one(open)).toBe('0')

  const undo = {
    instanceId,
    eventId: rejected.body.seq,
    version: (await read(angela, instanceId)).version,
    reason: 'There is money in the reserve',
  }
  expect((await post(angela, 'event.undone@1', undo)).status).toBe(201)
  const again = await read(starter, instanceId)
  expect(again.status).toMatchObject({ state: 'in-progress', currentStep: 'procurement_review' })
  expect(again.ended).toBeUndefined()

  // Finance is skipped for a small purchase, unless procurement asks.
  const asked = await choose('escalate', 'It would come out of the reserve')
  expect(asked.body.payload).toMatchObject({ currentStep: 'finance_approval' })
  expect((await read(starter, instanceId)).status.currentStep).toBe('finance_approval')
}, 60_000)

test('S18 a rebuild from the log gives the same rows (I4)', () => {
  const rows = () =>
    queryDatabase(
      databaseUrl,
      `select i.id, i.status, i.current_step, i.done, i.result, i.version, t.step, t.state
       from instances i left join tasks t on t.instance_id = i.id order by i.id, t.step`
    )
  const before = rows()
  expect(before.filter((row) => row.includes('rejected')).length).toBeGreaterThan(4)
  coforms('admin', 'rebuild')
  expect(rows()).toEqual(before)
}, 60_000)
