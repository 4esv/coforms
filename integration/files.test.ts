import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FileValue } from '../engine/files.js'
import { createPool, exportStore, importStore, rebuild, runMigrations } from '../server/db.js'
import { sweepFiles } from '../server/files.js'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// FM-1, FM-3, FM-4, D5, DE-4, DX-3, I4, I8, ADR 0031: the files of a request
// through the real server and PostgreSQL. A demo installation with the seeded
// organization needs no identity provider.

const REPO = join(import.meta.dirname, '..')
const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'files')
const copyUrl = databaseUrlForRun(testDatabaseUrl(), 'filescopy')
const directory = mkdtempSync(join(tmpdir(), 'coforms-files-'))
let origin = ''
let service: CoformsProcess | undefined
let flags: readonly string[] = []

const PDF = Buffer.from('%PDF-1.4\nthe quotation\n')

type View = {
  readonly version: number
  readonly editable: readonly string[]
  readonly values: Record<string, FileValue>
}

function coforms(args: readonly string[]) {
  return spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args],
    {
      cwd: directory,
      encoding: 'utf8',
      env: { ...process.env, COFORMS_CREDENTIALS: join(directory, 'credentials.json') },
    }
  )
}

function dropDatabase(url: string): void {
  const name = new URL(url).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

beforeAll(async () => {
  dropDatabase(databaseUrl)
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
    '--files-max-megabytes',
    '2',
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
  dropDatabase(databaseUrl)
  dropDatabase(copyUrl)
})

/** One signed-in person: their reads, their uploads and their intents. */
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
  const headers = { 'x-csrf-token': session.csrfToken, origin, cookie }
  return {
    id: session.principal.id,
    get,
    view: async (id: string): Promise<View> =>
      (await (await get(`/instances/${id}`)).json()) as View,
    upload: (
      id: string,
      field: string,
      file: string,
      content: Buffer | string,
      sent: Record<string, string> = headers
    ): Promise<Response> =>
      fetch(`${origin}/api/v1/instances/${id}/files/${field}?name=${encodeURIComponent(file)}`, {
        method: 'POST',
        headers: { ...sent, 'content-type': 'text/html' },
        body: new Uint8Array(Buffer.from(content)),
      }),
    post: (type: string, payload: Record<string, unknown>): Promise<Response> =>
      fetch(`${origin}/api/v1/operations`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ id: randomUUID(), type, at: Date.now(), payload }),
      }),
  }
}

type Person = Awaited<ReturnType<typeof person>>

async function draftOf(monica: Person, slug = 'purchase-requisition'): Promise<string> {
  const instanceId = randomUUID()
  const started = await monica.post('instance.started@1', {
    flow: slug,
    instanceId,
    values: { fund_type: '', sourcing: '', total: 0 },
  })
  expect(started.status, await started.clone().text()).toBe(201)
  return instanceId
}

test('FM-1 I8 a file goes into a draft, comes back whole, and nobody else reads it', async () => {
  const monica = await person('Monica Alvarez')
  const id = await draftOf(monica)
  const uploaded = await monica.upload(id, 'quotations', 'Angebot März.pdf', PDF)
  expect(uploaded.status, await uploaded.clone().text()).toBe(201)
  const file = (await uploaded.json()) as FileValue
  expect(file).toEqual({
    id: expect.any(String),
    name: 'Angebot März.pdf',
    size: PDF.length,
    type: 'application/pdf',
    sha256: createHash('sha256').update(PDF).digest('hex'),
  })
  // The upload changed no answer yet.
  expect((await monica.get(`/instances/${id}/files/quotations`)).status).toBe(404)
  const forged = await monica.post('draft.edited@1', {
    instanceId: id,
    values: { quotations: { ...file, sha256: '0'.repeat(64) } },
  })
  expect(forged.status).toBe(409)
  expect(await forged.json()).toMatchObject({ errors: [{ path: 'quotations' }] })
  const edited = await monica.post('draft.edited@1', {
    instanceId: id,
    values: { quotations: file },
  })
  expect(edited.status).toBe(201)

  const saved = await monica.get(`/instances/${id}/files/quotations`)
  expect(Buffer.from(await saved.arrayBuffer()).equals(PDF)).toBe(true)
  expect(saved.headers.get('content-type')).toBe('application/pdf')
  expect(saved.headers.get('content-disposition')).toMatch(/^attachment; .*M%C3%A4rz\.pdf$/)
  expect(saved.headers.get('x-content-type-options')).toBe('nosniff')
  const shown = await monica.get(`/instances/${id}/files/quotations?inline=true`)
  expect(shown.headers.get('content-disposition')).toMatch(/^inline/)
  expect(shown.headers.get('content-security-policy')).toContain("script-src 'none'")
  const list = (await (await monica.get(`/instances/${id}/files`)).json()) as { items: unknown[] }
  expect(list.items).toMatchObject([
    {
      field: 'quotations',
      file,
      content: 'available',
      uploadedBy: { id: monica.id, displayName: 'Monica Alvarez' },
    },
  ])

  // The file of a draft is as private as the draft (VT-4).
  const diane = await person('Diane Kaplan')
  for (const path of ['files', 'files/quotations']) {
    expect((await diane.get(`/instances/${id}/${path}`)).status).toBe(403)
  }
  expect((await diane.upload(id, 'quotations', 'mine.pdf', PDF)).status).toBe(403)
  // Nor may her own request hold the file of another one.
  const own = await draftOf(diane)
  const taken = await diane.post('draft.edited@1', {
    instanceId: own,
    values: { quotations: file },
  })
  expect(taken.status).toBe(409)
})

test('FM-3 FM-4 an upload is refused by its place, its type, its size and its token', async () => {
  const monica = await person('Monica Alvarez')
  const id = await draftOf(monica)
  const status = async (answer: Promise<Response>) => (await answer).status
  expect(await status(monica.upload(id, 'title', 'a.pdf', PDF))).toBe(403)
  expect(await status(monica.upload(id, 'nothing', 'a.pdf', PDF))).toBe(403)
  expect(await status(monica.upload(id, 'quotations', 'a.html', '<script>'))).toBe(415)
  expect(await status(monica.upload(id, 'quotations', 'a.png', PDF))).toBe(415)
  expect(await status(monica.upload(id, 'quotations', '', PDF))).toBe(400)
  const large = Buffer.concat([PDF, Buffer.alloc(2 * 1024 * 1024)])
  expect(await status(monica.upload(id, 'quotations', 'a.pdf', large))).toBe(413)
  const near = Buffer.concat([PDF, Buffer.alloc(1536 * 1024)])
  expect(await status(monica.upload(id, 'quotations', 'a.pdf', near))).toBe(201)
  expect(await status(monica.upload(id, 'quotations', 'a.pdf', PDF, { origin }))).toBe(401)
  expect(await status(monica.upload(randomUUID(), 'quotations', 'a.pdf', PDF))).toBe(404)
})

test('DE-4 FM-8 the demo files open for the people who decide, and the signatures cover them', async () => {
  const monica = await person('Monica Alvarez')
  const diane = await person('Diane Kaplan')
  const page = (await (await diane.get('/instances?assignee=me&limit=100')).json()) as {
    readonly items: readonly { readonly id: string }[]
  }
  let opened = 0
  for (const { id } of page.items) {
    const files = (await (await diane.get(`/instances/${id}/files`)).json()) as {
      readonly items: readonly { readonly field: string; readonly file: FileValue }[]
    }
    for (const { field, file } of files.items) {
      const answer = await diane.get(`/instances/${id}/files/${field}?inline=true`)
      const content = Buffer.from(await answer.arrayBuffer())
      expect(answer.status).toBe(200)
      expect(createHash('sha256').update(content).digest('hex')).toBe(file.sha256)
      expect(content.subarray(0, 4).toString('latin1')).toMatch(/^(%PDF|\x89PNG)$/)
      opened += 1
    }
  }
  expect(opened).toBeGreaterThan(0)
  expect(monica.id).not.toBe(diane.id)
})

test('ADR 0031 a file that nobody sent goes after a day, and one that somebody sent stays', async () => {
  const monica = await person('Monica Alvarez')
  const id = await draftOf(monica)
  const [first, second] = [
    (await (await monica.upload(id, 'quotations', 'a.pdf', PDF)).json()) as FileValue,
    (await (await monica.upload(id, 'quotations', 'b.pdf', PDF)).json()) as FileValue,
  ]
  await monica.post('draft.edited@1', { instanceId: id, values: { quotations: first } })
  await monica.post('draft.edited@1', { instanceId: id, values: { quotations: second } })
  const pool = createPool(databaseUrl)
  try {
    const held = Number(queryDatabase(databaseUrl, 'select count(*) from files')[0])
    expect(await sweepFiles(pool, Date.now())).toBe(0)
    // Two days later the draft holds the second file only; every file of the history was sent.
    const gone = await sweepFiles(pool, Date.now() + 48 * 3_600_000)
    expect(gone).toBeGreaterThan(0)
    expect(gone).toBeLessThan(20)
    expect(Number(queryDatabase(databaseUrl, 'select count(*) from files')[0])).toBe(held - gone)
  } finally {
    await pool.end()
  }
  expect((await monica.get(`/instances/${id}/files/quotations`)).status).toBe(200)
  const back = await monica.post('draft.edited@1', {
    instanceId: id,
    values: { quotations: first },
  })
  expect(back.status).toBe(409)
})

test('D5 I4 a redaction takes the content away from the store, a rebuild and a backup', async () => {
  const monica = await person('Monica Alvarez')
  const id = await draftOf(monica)
  const file = (await (await monica.upload(id, 'quotations', 'a.pdf', PDF)).json()) as FileValue
  await monica.post('draft.edited@1', { instanceId: id, values: { quotations: file } })
  const redact = { instanceId: id, field: 'quotations', reason: 'It holds a home address.' }
  expect((await monica.post('file.redacted@1', redact)).status).toBe(403)
  const eric = await person('Eric Halvorsen')
  const granted = await eric.post('config.grant.changed@1', {
    change: 'added',
    principal: eric.id,
    scopes: ['org.redact'],
    resource: 'org',
  })
  expect(granted.status, await granted.clone().text()).toBe(201)
  const done = await eric.post('file.redacted@1', redact)
  expect(done.status, await done.clone().text()).toBe(201)

  const gone = await monica.get(`/instances/${id}/files/quotations`)
  expect(gone.status).toBe(410)
  expect(await gone.json()).toMatchObject({ code: 'file-removed' })
  expect((await monica.view(id)).values.quotations).toEqual(file)
  const list = await (await monica.get(`/instances/${id}/files`)).json()
  expect(list).toMatchObject({ items: [{ content: 'removed' }] })

  const pool = createPool(databaseUrl)
  dropDatabase(copyUrl)
  queryDatabase(testDatabaseUrl(), `create database "${new URL(copyUrl).pathname.slice(1)}"`)
  const copy = createPool(copyUrl)
  try {
    await rebuild(pool)
    const count = 'select count(*), sum(length(bytes)) from file_contents'
    const before = queryDatabase(databaseUrl, count)
    const backup = JSON.parse(JSON.stringify(await exportStore(pool, '0.1.0', 1)))
    // Files need 2 at least, and the agents of the demo organization make it 3.
    expect(backup.format).toBe(3)
    expect(
      JSON.stringify(backup.files.find((entry: FileValue) => entry.id === file.id))
    ).not.toContain('content')
    await runMigrations(copy)
    await importStore(copy, backup)
    expect(queryDatabase(copyUrl, count)).toEqual(before)
    expect(queryDatabase(copyUrl, `select 1 from file_contents where id = '${file.id}'`)).toEqual(
      []
    )
  } finally {
    await pool.end()
    await copy.end()
  }
})

test('DX-3 the CLI uploads a file with --set and saves it again', async () => {
  const login = coforms(['login', '--server', origin, '--as', 'Monica Alvarez'])
  expect(login.status, login.stderr).toBe(0)
  const monica = await person('Monica Alvarez')
  const id = await draftOf(monica)
  writeFileSync(join(directory, 'quote.pdf'), PDF)
  const edit = coforms(['instance', 'edit', id, '--set', 'quotations=@quote.pdf'])
  expect(edit.status, edit.stderr).toBe(0)
  const listed = coforms(['instance', 'files', id])
  expect(listed.stdout).toContain('quotations  quote.pdf  application/pdf')
  const saved = coforms(['instance', 'file', id, 'quotations', '--output', 'copy.pdf'])
  expect(saved.status, saved.stderr).toBe(0)
  expect(readFileSync(join(directory, 'copy.pdf')).equals(PDF)).toBe(true)
  const twice = coforms(['instance', 'file', id, 'quotations', '--output', 'copy.pdf'])
  expect(twice.status).not.toBe(0)
  expect(twice.stderr).toContain('exists already')
  const missing = coforms(['instance', 'edit', id, '--set', 'quotations=@nothing.pdf'])
  expect(missing.stderr).toContain('cannot read the file')
})
