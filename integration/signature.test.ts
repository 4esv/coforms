import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { SignatureView } from '../engine/signature.js'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// FM-8, DE-4, OU-1, I4, I8, ADR 0020: signatures through the real server and
// PostgreSQL, whose jsonb keeps no key order. A demo installation with the
// seeded museum needs no identity provider. No browser runs here.

const REPO = join(import.meta.dirname, '..')
const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'signature')
const directory = mkdtempSync(join(tmpdir(), 'coforms-signature-'))
let origin = ''
let service: CoformsProcess | undefined
let flags: readonly string[] = []

type View = {
  readonly version: number
  readonly status: { readonly currentStep?: string; readonly state: string }
  readonly values: Record<string, unknown>
  readonly names: Record<string, string>
  readonly signatures?: readonly SignatureView[]
}
type Row = {
  readonly id: string
  readonly flowSlug: string
  readonly step?: { readonly key: string }
}

function coforms(args: readonly string[]) {
  return spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args],
    {
      cwd: REPO,
      encoding: 'utf8',
      env: { ...process.env, COFORMS_CREDENTIALS: join(directory, 'credentials.json') },
    }
  )
}

function dropDatabase(): void {
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

beforeAll(async () => {
  dropDatabase()
  origin = `http://127.0.0.1:${await freePort()}`
  flags = [
    '--config',
    join(directory, 'coforms.toml'),
    '--public-url',
    origin,
    '--database-url',
    databaseUrl,
    '--identity-provider',
    'demo',
  ]
  const init = coforms(['init', '--no-serve', '--admin-email', 'admin@demo.local', ...flags])
  expect(init.status, init.stderr).toBe(0)
  const seed = coforms(['seed', 'demo', '--profile', 'organization', ...flags])
  expect(seed.status, seed.stderr).toBe(0)
  service = await startCoforms(['serve', ...flags], origin)
}, 120_000)

afterAll(async () => {
  await service?.stop()
  rmSync(directory, { recursive: true, force: true })
  dropDatabase()
})

/** One signed-in person: their cookie, their reads and their intents. */
async function person(name: string) {
  const chosen = await fetch(`${origin}/api/v1/auth/demo`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin },
    body: JSON.stringify({ principal: name }),
  })
  expect(chosen.status, name).toBeLessThan(300)
  const cookie = chosen.headers
    .getSetCookie()
    .map((entry) => entry.split(';')[0])
    .join('; ')
  const get = (path: string): Promise<Response> =>
    fetch(`${origin}/api/v1${path}`, { headers: { cookie } })
  const session = (await (await get('/session')).json()) as {
    readonly principal: { readonly id: string }
    readonly csrfToken: string
  }
  return {
    id: session.principal.id,
    get,
    view: async (instanceId: string): Promise<View> =>
      (await (await get(`/instances/${instanceId}`)).json()) as View,
    row: async (flow: string, step: string): Promise<Row> => {
      const page = (await (await get(`/instances?flow=${flow}&step=${step}`)).json()) as {
        readonly items: readonly Row[]
      }
      const [row] = page.items
      if (row === undefined) throw new Error(`nothing waits at ${flow} ${step}`)
      return row
    },
    post: (type: string, payload: Record<string, unknown>): Promise<Response> =>
      fetch(`${origin}/api/v1/operations`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-csrf-token': session.csrfToken,
          origin,
          cookie,
        },
        // A client that lies about the time and the person changes nothing.
        body: JSON.stringify({ id: randomUUID(), type, at: 1, actor: 'user:other', payload }),
      }),
  }
}

test('FM-8 the server records the signer and its own time, and refuses a made-up record', async () => {
  const ingrid = await person('Ingrid Solheim')
  const { id: instanceId } = await ingrid.row('purchase-over-250', 'director')
  const before = Date.now()
  expect(
    (
      await ingrid.post('step.claimed@1', {
        instanceId,
        expectedVersion: (await ingrid.view(instanceId)).version,
      })
    ).status
  ).toBe(201)
  const { version } = await ingrid.view(instanceId)
  const complete = (signature?: unknown): Promise<Response> =>
    ingrid.post('step.completed@1', {
      instanceId,
      version,
      outcome: 'approve',
      values: {
        director_note: 'Before the frost, please.',
        ...(signature === undefined ? {} : { director_signature: signature }),
      },
    })
  for (const signature of [
    undefined,
    { typed: 'Ingrid Solheim', signer: 'user:other' },
    { signer: ingrid.id, at: 1, method: 'typed', name: 'Ingrid Solheim' },
    { drawn: '<svg/>' },
  ]) {
    const refused = await complete(signature)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ errors: [{ path: 'director_signature' }] })
  }
  const drawn = [[60, 150, 120, 40, 180, 160, 300, 90]]
  const accepted = await complete({ drawn })
  expect(accepted.status, await accepted.clone().text()).toBe(201)

  const view = await ingrid.view(instanceId)
  const [signature] = view.signatures ?? []
  expect(signature).toMatchObject({
    field: 'director_signature',
    signer: ingrid.id,
    statement: 'This is my decision on this purchase',
    method: 'drawn',
    strokes: drawn,
    state: 'valid',
    changed: [],
  })
  expect(signature?.at).toBeGreaterThanOrEqual(before)
  expect(view.names[ingrid.id]).toBe('Ingrid Solheim')
  // No client reads the digests of the covered fields.
  expect(JSON.stringify(signature)).not.toContain('covers')

  const pdf = await ingrid.get(`/instances/${instanceId}/pdf?step=director`)
  const text = await textOf(new Uint8Array(await pdf.arrayBuffer()))
  expect(text).toContain('Signed by Ingrid Solheim')
  expect(text).toContain('Check: valid')
  expect(text).toContain(`Hash: ${signature?.hash?.slice(0, 16)}`)
})

test('FM-8 a plan that changed after the safety check says so and needs a new signature', async () => {
  const kofi = await person('Kofi Mensah')
  const page = (await (await kofi.get('/instances?flow=exhibit-proposal&step=safety')).json()) as {
    readonly items: readonly Row[]
  }
  const views = await Promise.all(page.items.map((row) => kofi.view(row.id)))
  const index = views.findIndex((view) => view.signatures !== undefined)
  const instanceId = page.items[index]?.id ?? ''
  expect(views[index]?.signatures?.[0]).toMatchObject({
    step: 'safety',
    signer: kofi.id,
    state: 'changed',
    changed: [{ key: 'floor_area' }, { key: 'hazards' }, { key: 'sketch' }],
  })
  const claimed = await kofi.post('step.claimed@1', {
    instanceId,
    expectedVersion: views[index]?.version,
  })
  expect(claimed.status).toBe(201)
  const { version } = await kofi.view(instanceId)
  const values = { safety_controls: 'One way round the two walls, marked on the floor.' }
  const intent = { instanceId, version, outcome: 'approve' }
  const refused = await kofi.post('step.completed@1', { ...intent, values })
  expect(refused.status).toBe(409)
  expect(await refused.json()).toMatchObject({
    errors: [{ path: 'safety_signature', message: expect.stringContaining('new signature') }],
  })
  const signed = await kofi.post('step.completed@1', {
    ...intent,
    values: { ...values, safety_signature: { typed: 'Kofi Mensah' } },
  })
  expect(signed.status).toBe(201)
  expect((await kofi.view(instanceId)).signatures?.[0]).toMatchObject({
    state: 'valid',
    method: 'typed',
    name: 'Kofi Mensah',
  })
})

test('FM-8 I4 a value that somebody edits in the store shows at the next read', async () => {
  const ingrid = await person('Ingrid Solheim')
  const [row] = queryDatabase(
    databaseUrl,
    `select payload->>'instanceId' from events
     where type = 'step.completed@1' and payload->'signatures' ? 'director_signature'
     order by seq limit 1`
  )
  const instanceId = String(row).trim()
  expect((await ingrid.view(instanceId)).signatures?.[0]?.state).toBe('valid')
  queryDatabase(
    databaseUrl,
    `update events set payload = jsonb_set(payload, '{values,total}', '1')
     where type = 'instance.submitted@1' and payload->>'instanceId' = '${instanceId}'`
  )
  expect((await ingrid.view(instanceId)).signatures?.[0]).toMatchObject({
    state: 'changed',
    changed: [{ key: 'total' }],
  })
})

test('FM-8 DX-3 the command line signs with --set and shows the check', async () => {
  const login = coforms(['login', '--server', origin, '--as', 'Tomasz Zielinski'])
  expect(login.status, login.stderr).toBe(0)
  const tomasz = await person('Tomasz Zielinski')
  const { id } = await tomasz.row('equipment-loan', 'return')
  expect(coforms(['task', 'claim', id]).status).toBe(0)
  const values = ['--set', 'returned_on=2026-12-01', '--set', 'condition_back=Good']
  const complete = ['task', 'complete', id, '--outcome', 'returned', ...values]
  const refused = coforms(complete)
  expect(refused.status).not.toBe(0)
  expect(refused.stderr).toContain('received_by')
  const signed = coforms([...complete, '--set', 'received_by=signed:Tomasz Zielinski'])
  expect(signed.status, signed.stderr).toBe(0)
  const shown = coforms(['task', 'show', id])
  expect(shown.stdout).toContain(`signed by ${tomasz.id}`)
  expect(shown.stdout).toContain('(received_by, valid)')
})

/** The text of every page. */
async function textOf(data: Uint8Array): Promise<string> {
  const document = await pdfjs.getDocument({ data, useSystemFonts: true }).promise
  const pages = []
  for (let number = 1; number <= document.numPages; number += 1) {
    const content = await (await document.getPage(number)).getTextContent()
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '))
  }
  return pages.join('\n')
}
