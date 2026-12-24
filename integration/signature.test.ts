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
// seeded organization needs no identity provider. No browser runs here.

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
  const catherine = await person('Catherine Brandt')
  const { id: instanceId } = await catherine.row('purchase-requisition', 'executive_approval')
  const before = Date.now()
  expect(
    (
      await catherine.post('step.claimed@1', {
        instanceId,
        expectedVersion: (await catherine.view(instanceId)).version,
      })
    ).status
  ).toBe(201)
  const { version } = await catherine.view(instanceId)
  const complete = (signature?: unknown): Promise<Response> =>
    catherine.post('step.completed@1', {
      instanceId,
      version,
      outcome: 'approve',
      values: {
        ...(signature === undefined ? {} : { executive_signature: signature }),
      },
    })
  for (const signature of [
    undefined,
    { typed: 'Catherine Brandt', signer: 'user:other' },
    { signer: catherine.id, at: 1, method: 'typed', name: 'Catherine Brandt' },
    { drawn: '<svg/>' },
  ]) {
    const refused = await complete(signature)
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ errors: [{ path: 'executive_signature' }] })
  }
  const drawn = [[60, 150, 120, 40, 180, 160, 300, 90]]
  const accepted = await complete({ drawn })
  expect(accepted.status, await accepted.clone().text()).toBe(201)

  const view = await catherine.view(instanceId)
  const signature = view.signatures?.find((entry) => entry.field === 'executive_signature')
  expect(signature).toMatchObject({
    field: 'executive_signature',
    signer: catherine.id,
    statement: 'I authorize this purchase on behalf of the University.',
    method: 'drawn',
    strokes: drawn,
    state: 'valid',
    changed: [],
  })
  expect(signature?.at).toBeGreaterThanOrEqual(before)
  expect(view.names[catherine.id]).toBe('Catherine Brandt')
  // No client reads the digests of the covered fields.
  expect(JSON.stringify(signature)).not.toContain('covers')

  const pdf = await catherine.get(`/instances/${instanceId}/pdf?step=executive_approval`)
  const text = await textOf(new Uint8Array(await pdf.arrayBuffer()))
  expect(text).toContain('Catherine Brandt, Executive approval')
  expect(text).toContain('Valid: nothing changed after the signature')
  expect(text).toContain(`Fingerprint ${signature?.hash?.slice(0, 16)}`)
})

test('FM-8 a budget that changed after the dean signed says so and needs a new signature', async () => {
  const william = await person('William Achterberg')
  const page = (await (
    await william.get('/instances?flow=research-proposal&step=dean_of_engineering')
  ).json()) as { readonly items: readonly Row[] }
  const views = await Promise.all(page.items.map((row) => william.view(row.id)))
  const index = views.findIndex((view) => view.signatures !== undefined)
  const instanceId = page.items[index]?.id ?? ''
  expect(views[index]?.signatures?.[0]).toMatchObject({
    step: 'dean_of_engineering',
    signer: william.id,
    state: 'changed',
    changed: [{ key: 'direct_costs' }, { key: 'total' }, { key: 'budget_file' }],
  })
  const claimed = await william.post('step.claimed@1', {
    instanceId,
    expectedVersion: views[index]?.version,
  })
  expect(claimed.status).toBe(201)
  const { version } = await william.view(instanceId)
  const intent = { instanceId, version, outcome: 'approve' }
  const refused = await william.post('step.completed@1', { ...intent, values: {} })
  expect(refused.status).toBe(409)
  expect(await refused.json()).toMatchObject({
    errors: [
      {
        path: 'dean_of_engineering_signature',
        message: expect.stringContaining('new signature'),
      },
    ],
  })
  const signed = await william.post('step.completed@1', {
    ...intent,
    values: { dean_of_engineering_signature: { typed: 'William Achterberg' } },
  })
  expect(signed.status).toBe(201)
  expect((await william.view(instanceId)).signatures?.[0]).toMatchObject({
    state: 'valid',
    method: 'typed',
    name: 'William Achterberg',
  })
})

test('FM-8 I4 a value that somebody edits in the store shows once the log is read again', async () => {
  const robert = await person('Robert Lindqvist')
  const [row] = queryDatabase(
    databaseUrl,
    `select payload->>'instanceId' from events
     where type = 'step.completed@1' and payload->'signatures' ? 'finance_signature'
     order by seq limit 1`
  )
  const instanceId = String(row).trim()
  expect((await robert.view(instanceId)).signatures?.[0]?.state).toBe('valid')
  queryDatabase(
    databaseUrl,
    `update events set payload = jsonb_set(payload, '{values,total}', '1')
     where type in ('instance.started@1', 'instance.submitted@1')
       and payload->>'instanceId' = '${instanceId}'`
  )
  // A running server holds the events that it read, because the log only grows (I4).
  await service?.stop()
  service = await startCoforms(['serve', ...flags], origin)
  expect((await robert.view(instanceId)).signatures?.[0]).toMatchObject({
    state: 'changed',
    changed: [{ key: 'total' }],
  })
})

test('FM-8 DX-3 the command line signs with --set and shows the check', async () => {
  const login = coforms(['login', '--server', origin, '--as', 'Robert Lindqvist'])
  expect(login.status, login.stderr).toBe(0)
  const robert = await person('Robert Lindqvist')
  const { id } = await robert.row('contract-review', 'director_signature')
  expect(coforms(['task', 'claim', id]).status).toBe(0)
  const complete = ['task', 'complete', id, '--outcome', 'approve']
  const refused = coforms(complete)
  expect(refused.status).not.toBe(0)
  expect(refused.stderr).toContain('director_signature_signature')
  const signed = coforms([
    ...complete,
    '--set',
    'director_signature_signature=signed:Robert Lindqvist',
  ])
  expect(signed.status, signed.stderr).toBe(0)
  const shown = coforms(['task', 'show', id])
  expect(shown.stdout).toContain(`signed by ${robert.id}`)
  expect(shown.stdout).toContain('(director_signature_signature, valid)')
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
