import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import type { FlowPerformance, SubmissionList } from '../interface/client/client.js'
import { databaseUrlForRun, freePort, queryDatabase, testDatabaseUrl } from './config.js'
import { type CoformsProcess, startCoforms } from './server.js'

// VT-9, VT-4, FM-3, I8, DX-3: a form over time and its rows as CSV, on the six
// weeks of the demo organization, through the real binary. The demo directory
// signs people in, so the suite needs PostgreSQL alone, and no browser.

const REPO = join(import.meta.dirname, '..')
const databaseUrl = databaseUrlForRun(testDatabaseUrl(), 'performance')
const directory = mkdtempSync(join(tmpdir(), 'coforms-performance-'))
const TRAVEL = '/api/v1/flows/travel-request'
let origin = ''
let service: CoformsProcess | undefined

/** Run one command of the binary as one person, who keeps a credential file of their own. */
function coforms(person: string, args: readonly string[]) {
  const credentials = join(directory, `${person}.json`)
  return spawnSync(
    process.execPath,
    ['--experimental-strip-types', join(REPO, 'cli', 'main.ts'), ...args],
    { cwd: directory, encoding: 'utf8', env: { ...process.env, COFORMS_CREDENTIALS: credentials } }
  )
}

/** Read a path of the API as one person of the museum. */
async function read(person: string, path: string): Promise<Response> {
  const file = join(directory, `${person}.json`)
  if (!existsSync(file)) {
    const signed = coforms(person, ['login', '--server', origin, '--as', person])
    expect(signed.status, signed.stderr).toBe(0)
  }
  const token = /"accessToken":\s*"([^"]+)"/.exec(readFileSync(file, 'utf8'))?.[1]
  return fetch(`${origin}${path}`, { headers: { authorization: `Bearer ${token}` } })
}

async function performance(person: string, query = ''): Promise<FlowPerformance> {
  const response = await read(person, `${TRAVEL}/performance${query}`)
  expect(response.status, await response.clone().text()).toBe(200)
  return (await response.json()) as FlowPerformance
}

/** The records of a CSV file, by the names of its header (RFC 4180). */
function records(text: string): readonly Readonly<Record<string, string>>[] {
  const rows: string[][] = [[]]
  for (const [, quoted, plain, end] of text.matchAll(
    /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n|$)/g
  )) {
    rows[rows.length - 1]?.push(quoted?.replaceAll('""', '"') ?? plain ?? '')
    if (end === '\r\n') rows.push([])
    if (end === '') break
  }
  const [head = [], ...body] = rows
  return body
    .filter((row) => row.length === head.length)
    .map((row) => Object.fromEntries(head.map((name, at) => [name, row[at] ?? ''])))
}

function dropDatabase(): void {
  const name = new URL(databaseUrl).pathname.slice(1)
  queryDatabase(testDatabaseUrl(), `drop database if exists "${name}" with (force)`)
}

beforeAll(async () => {
  dropDatabase()
  origin = `http://127.0.0.1:${await freePort()}`
  const flags = [
    ...['--config', join(directory, 'coforms.toml'), '--public-url', origin],
    ...['--database-url', databaseUrl, '--identity-provider', 'demo'],
    ...['--keycloak-url', 'http://127.0.0.1:1'],
  ]
  const init = coforms('admin', ['init', '--no-serve', '--admin-email', 'a@demo.local', ...flags])
  expect(init.status, init.stderr).toBe(0)
  const seed = coforms('admin', ['seed', 'demo', '--profile', 'organization', ...flags])
  expect(seed.status, seed.stderr).toBe(0)
  service = await startCoforms(['serve', ...flags], origin)
}, 120_000)

afterAll(async () => {
  await service?.stop()
  rmSync(directory, { recursive: true, force: true })
  dropDatabase()
})

test('VT-9 the owner of a form reads where the time goes', async () => {
  const whole = await performance('Dilys Morgan')
  expect(whole.partial).toBe(false)
  expect(whole.finding, 'the six weeks say something').toMatchObject({
    step: 'finance',
    part: 'waiting',
  })
  expect(whole.finding?.ms).toBeLessThanOrEqual(whole.finding?.ofMs ?? 0)
  const sum = (part: 'started' | 'finished') =>
    whole.weeks.reduce((total, week) => total + week[part], 0)
  expect(sum('started')).toBe(whole.totals.started)
  expect(sum('finished')).toBe(whole.totals.finished)
  // The board and the page count the same passes.
  const board = await (await read('Dilys Morgan', `${TRAVEL}/board`)).json()
  expect(whole.steps.slice(1).map((step) => [step.key, step.passes, step.open])).toEqual(
    board.steps
      .slice(1)
      .map((step: Record<string, unknown>) => [step.key, step.passes, step.waiting])
  )
  // The versions share the submissions out.
  const versions = await Promise.all(
    whole.versions.map((entry) => performance('Dilys Morgan', `?version=${entry.version}`))
  )
  expect(versions.length).toBe(2)
  expect(versions.reduce((total, read) => total + read.totals.started, 0)).toBe(
    whole.totals.started
  )
})

test('VT-9 I8 the numbers and the rows cover only what the reader may open', async () => {
  const mine = await performance('Arjun Pillai')
  expect(mine.partial).toBe(true)
  expect(mine.totals.started).toBe(1)
  expect(JSON.stringify(mine), 'no person of a submission that is closed to them').not.toContain(
    'Beatriz'
  )
  const rows = records(await (await read('Arjun Pillai', `${TRAVEL}/export.csv`)).text())
  expect(rows.map((row) => row.starter)).toEqual(['Arjun Pillai'])
  expect((await read('Arjun Pillai', '/api/v1/flows/nothing-here/export.csv')).status).toBe(404)
  expect((await read('Arjun Pillai', `${TRAVEL}/performance?from=2026-02-30`)).status).toBe(400)
  expect((await read('Arjun Pillai', `${TRAVEL}/export.csv?version=x`)).status).toBe(400)
  expect((await fetch(`${origin}${TRAVEL}/export.csv`)).status).toBe(401)
})

test('VT-9 VT-4 FM-3 the file has a row for each submission, with its times and its values', async () => {
  const response = await read('Dilys Morgan', `${TRAVEL}/export.csv`)
  expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
  expect(response.headers.get('content-disposition')).toContain('travel-request.csv')
  const bytes = new Uint8Array(await response.arrayBuffer())
  expect([...bytes.slice(0, 3)], 'a spreadsheet needs the mark').toEqual([0xef, 0xbb, 0xbf])
  const rows = records(new TextDecoder().decode(bytes))
  const list = (await (
    await read('Dilys Morgan', '/api/v1/instances?flow=travel-request&sort=submitted&limit=200')
  ).json()) as SubmissionList
  expect(rows.map((row) => row.id)).toEqual(list.items.map((item) => item.id))
  expect(rows.every((row) => row.state !== 'draft')).toBe(true)

  const rejected = rows.find((row) => row['finance.outcome'] === 'reject')
  expect(rejected).toMatchObject({
    form: 'travel-request',
    starter: 'Hana Watabe',
    state: 'done',
    'manager.outcome': 'approve',
    'manager.passes': '1',
    'values.destination': 'Aldermere city museum',
    'values.total': '1450',
  })
  // The reason for a rejection is a comment on the timeline, not an answer (WF-2).
  expect(rejected?.['values.finance_note']).toBe('')
  expect(
    rows.find((row) => row['values.destination'] === 'Orrin Bay glassworks'),
    'a finished step shows what it added'
  ).toMatchObject({
    'finance.outcome': 'approve',
    'values.absence_cover': 'Hana answers the phone in the workshop',
    'values.approved_amount': '288',
    'values.finance_note': 'Fine. Ask the glassworks for an invoice in the name of the museum.',
  })
  const waiting = rows.find((row) => row.current_step === 'manager')
  expect(waiting?.['finance.entered_at']).toBe('')
  expect(rows.find((row) => row.send_backs === '1')?.['manager.passes']).toBe('2')
})

test('VT-9 the list exports with its filters, and over several forms without their fields', async () => {
  const over = await read('Dilys Morgan', '/api/v1/instances/export.csv?state=overdue')
  const rows = records(await over.text())
  expect(rows.length).toBeGreaterThan(1)
  expect(new Set(rows.map((row) => row.form)).size).toBeGreaterThan(1)
  expect(Object.keys(rows[0] ?? {}).some((name) => name.startsWith('values.'))).toBe(false)
  const one = await read('Dilys Morgan', '/api/v1/instances/export.csv?flow=travel-request&q=Kofi')
  const kofi = records(await one.text())
  expect(new Set(kofi.map((row) => row.starter))).toEqual(new Set(['Kofi Mensah']))
  expect(Object.keys(kofi[0] ?? {})).toContain('values.destination')
})

test('VT-9 DX-3 the command line prints the numbers and writes the file', async () => {
  await read('Dilys Morgan', TRAVEL)
  const shown = coforms('Dilys Morgan', ['flow', 'performance', 'travel-request', '--json'])
  expect(shown.status, shown.stderr).toBe(0)
  expect(JSON.parse(shown.stdout)).toMatchObject({ ok: true, slug: 'travel-request' })
  const wrote = coforms('Dilys Morgan', ['flow', 'export', 'travel-request', '--out', 'trips.csv'])
  expect(wrote.status, wrote.stderr).toBe(0)
  const file = readFileSync(join(directory, 'trips.csv'), 'utf8')
  expect(file).toBe(`\uFEFF${await (await read('Dilys Morgan', `${TRAVEL}/export.csv`)).text()}`)
  const none = coforms('Dilys Morgan', ['flow', 'export', 'nothing', '--out', 'none.csv'])
  expect(none.status).toBe(1)
  expect(existsSync(join(directory, 'none.csv'))).toBe(false)
})
