import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { arrivalText } from './download.js'
import { digest, digests, PAGE, pack, pageAt, type Tree, unpack, ZERO } from './pack.js'
import {
  changedSince,
  changesOf,
  nextTransaction,
  type SavedRecord,
  startedFrom,
  unsentEdits,
  unusable,
} from './saved.js'

// The browser edition saves the pages of its database that changed. These
// tests hold a save to what the files are after it; tools/preview/prove.mjs
// saves and opens a real database.

/** A file of whole and broken pages, each filled with one number. */
const fileOf = (...pages: readonly (readonly [fill: number, size?: number])[]): Uint8Array => {
  const bytes = new Uint8Array(pages.reduce((sum, [, size = PAGE]) => sum + size, 0))
  let at = 0
  for (const [fill, size = PAGE] of pages) {
    bytes.fill(fill, at, at + size)
    at += size
  }
  return bytes
}

const all = () => true

test('a pack holds every file and folder, and each page once', () => {
  const tree: Tree = new Map([
    ['/base', null],
    ['/base/1', fileOf([1], [2], [0], [3, 100])],
    ['/base/2', fileOf([2], [1])],
    ['/empty', new Uint8Array()],
  ])
  const packed = pack(tree)
  // One page of names, and the pages 1, 2 and 3.
  expect(packed.length).toBe(4 * PAGE)
  const opened = unpack(packed)
  expect(opened.tree).toEqual(tree)
  expect(opened.digests).toEqual(digests(tree))
})

test('only a page of zeros has the digest of zero', () => {
  expect(digest(new Uint8Array(PAGE))).toBe(ZERO)
  const seen = new Set<number>()
  for (let at = 0; at < 200; at += 1) {
    const page = new Uint8Array(PAGE)
    page[at * 40] = 1
    seen.add(digest(page))
  }
  expect(seen.size).toBe(200)
  expect(seen.has(ZERO)).toBe(false)
})

test('a save writes the pages that changed and no other', () => {
  const before: Tree = new Map([
    ['/a', fileOf([1], [2])],
    ['/b', fileOf([3])],
  ])
  const after: Tree = new Map([
    ['/a', fileOf([1], [9], [4])],
    ['/b', fileOf([3])],
  ])
  const changes = changesOf(after, digests(before), new Set(), all)
  expect([...changes.pages.keys()]).toEqual(['/a#1', '/a#2'])
  expect(changes.pages.get('/a#1')).toEqual(pageAt(fileOf([9]), 0))
  expect(changes.gone).toEqual([])
  expect(changes.held).toEqual(digests(after))
})

test('a page that became empty is saved as empty', () => {
  const before = digests(new Map([['/a', fileOf([1], [2])]]))
  const changes = changesOf(new Map([['/a', fileOf([1], [0])]]), before, new Set(), all)
  expect([...changes.pages]).toEqual([['/a#1', new Uint8Array()]])
})

test('a file that was cut or erased takes no page from the snapshot when it grows again', () => {
  const before = digests(
    new Map([
      ['/cut', fileOf([1], [2])],
      ['/gone', fileOf([3])],
    ])
  )
  const cut = changesOf(new Map([['/cut', fileOf([1])]]), before, new Set(), all)
  expect([...cut.replaced].sort()).toEqual(['/cut', '/gone'])
  expect([...cut.gone].sort()).toEqual(['/cut#0', '/cut#1', '/gone#0'])
  // All of the shorter file is written, for the snapshot no longer counts.
  expect([...cut.pages.keys()]).toEqual(['/cut#0'])
  const again = changesOf(
    new Map([
      ['/cut', fileOf([1], [0])],
      ['/gone', fileOf([0])],
    ]),
    cut.held,
    cut.replaced,
    all
  )
  expect(again.pages.size).toBe(0)
  expect([...again.replaced].sort()).toEqual(['/cut', '/gone'])
})

test('a save does not read a file that nobody wrote to', () => {
  const before = digests(new Map([['/a', fileOf([1])]]))
  const changes = changesOf(new Map([['/a', fileOf([2])]]), before, new Set(), () => false)
  expect(changes.pages.size).toBe(0)
})

test('DE-5: a build opens a saved database whose schema it can bring forward', () => {
  const record: SavedRecord = {
    format: 1,
    build: 'old',
    control: '1.2',
    migrations: { '0001_init.sql': 'a' },
    demoTime: 0,
    page: undefined,
    files: [],
    replaced: [],
  }
  const newer = { control: '1.2', migrations: { '0001_init.sql': 'a', '0002_more.sql': 'b' } }
  expect(unusable(record, newer)).toBeUndefined()
  expect(unusable(record, { ...newer, control: '1.3' })).toMatch(/PostgreSQL/)
  expect(unusable(record, { ...newer, migrations: { '0001_init.sql': 'z' } })).toMatch(/0001/)
  expect(unusable({ ...record, format: 2 }, newer)).toMatch(/form/)
})

/** A database whose checkpoint names a transaction, and that says whether a person wrote after the start. */
const database =
  (next: string, changed: boolean | Error) =>
  async (text: string): Promise<{ rows: Record<string, unknown>[] }> => {
    if (/pg_control_checkpoint/.test(text)) return { rows: [{ next }] }
    if (changed instanceof Error) throw changed
    return { rows: [{ changed }] }
  }

test('DE-4: a workspace that nobody changed is known by its transactions', async () => {
  const control = new Uint8Array(PAGE)
  new DataView(control.buffer).setBigUint64(72, 935n, true)
  expect(nextTransaction(new Map([['/global/pg_control', control]]))).toBe(935n)
  expect(nextTransaction(new Map())).toBeUndefined()
  expect(await changedSince(database('1282', false), 935n, 1282n)).toBe(false)
  expect(await changedSince(database('1282', true), 935n, 1282n)).toBe(true)
})

test('DE-4: a doubt about a workspace keeps it', async () => {
  const quiet = database('1282', false)
  // The place in the control file is another one in this PostgreSQL.
  expect(await changedSince(quiet, 0n, 0n)).toBe(true)
  expect(await changedSince(quiet, 935n, 17n)).toBe(true)
  expect(await changedSince(quiet, 5000n, 1282n)).toBe(true)
  expect(await changedSince(quiet, undefined, 1282n)).toBe(true)
  // A schema without one of the tables, or no answer at all.
  expect(await changedSince(database('1282', new Error('no table')), 935n, 1282n)).toBe(true)
  expect(await changedSince(async () => ({ rows: [] }), 935n, 1282n)).toBe(true)
})

test('DF-3: edits of a form that only this device has are work', () => {
  const held = JSON.stringify({ server: { version: 1 }, view: { steps: [] }, conflicts: [] })
  expect(unsentEdits({ stored: { 'coforms.builder.u1.travel': held } })).toBe(true)
  expect(unsentEdits({ stored: { 'coforms.builder.fields.start': '{"width":280}' } })).toBe(false)
  expect(unsentEdits({ stored: { 'coforms.pref.theme': '"dark"' } })).toBe(false)
  expect(unsentEdits(undefined)).toBe(false)
})

test('DE-4: a saved workspace names the snapshot that it started from', () => {
  const base = Uint8Array.of(1, 2, 3)
  const name = createHash('sha256').update(base).digest('hex').slice(0, 12)
  expect(startedFrom(base.buffer, `database-${name}`)).toBe(true)
  expect(startedFrom(Uint8Array.of(1, 2).buffer, `database-${name}`)).toBe(false)
})

test('the download says how long it takes only when that is long', () => {
  expect(arrivalText(1e6, 6e6, 500)).toBe('Downloading, 1.0 of 6.0 MB')
  expect(arrivalText(1e6, 6e6, 5_000)).toBe('Downloading, 1.0 of 6.0 MB, about 25 seconds left')
  expect(arrivalText(5.9e6, 6e6, 5_000)).toBe('Downloading, 5.9 of 6.0 MB')
})
