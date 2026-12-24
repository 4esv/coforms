// The browser edition: the database of a visitor, kept in IndexedDB. The first
// save keeps the packed snapshot that the database started from, and every save
// writes the pages that differ from it (pack.ts), in one transaction: a reload
// at any moment finds one whole database or the one before it.
//
// The saved database needs nothing of the build that made it, so a newer build
// opens it and runs its own migrations on it. `unusable` says when it cannot.

import {
  type Digests,
  digest,
  type FileSystem,
  PAGE,
  pageAt,
  readTree,
  type Tree,
  unpack,
  ZERO,
} from './pack.js'

const NAME = 'coforms-preview'
const FORMAT = 1

/** What the page keeps beside the database: who is on which screen, the mail and so on. */
export type PageState = Record<string, unknown>

/** What a build needs to know of a database to open it. */
export type Origin = {
  /** The build that wrote it last. */
  readonly build: string
  /** The versions in `pg_control`: PostgreSQL opens the files of the same pair only. */
  readonly control: string
  /** The migrations that ran, each with the digest of its text. */
  readonly migrations: Readonly<Record<string, string>>
}

export type SavedRecord = Origin & {
  readonly format: number
  /** The time in the demo at the save. */
  readonly demoTime: number
  readonly page: PageState | undefined
  /** Every file with its size, and every folder with -1. */
  readonly files: readonly (readonly [path: string, size: number])[]
  /** The files of the snapshot that a later file with the same name replaced. */
  readonly replaced: readonly string[]
}

/** Why a build cannot open a saved database, or undefined when it can. */
export function unusable(record: SavedRecord, now: Omit<Origin, 'build'>): string | undefined {
  if (record.format !== FORMAT) return 'it was saved in another form'
  if (record.control !== now.control) return 'it needs another version of PostgreSQL'
  for (const [version, text] of Object.entries(record.migrations)) {
    if (now.migrations[version] !== text) return `its schema has another ${version}`
  }
  return undefined
}

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

const finished = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error ?? new Error('the save was aborted'))
  })

/**
 * Open the storage. A sandboxed page has none: `indexedDB` is absent, or the
 * read of it or the open throws, and Safari has let an open wait forever.
 */
export async function openStorage(wait = 3_000): Promise<IDBDatabase | undefined> {
  try {
    const request = indexedDB.open(NAME, 1)
    request.onupgradeneeded = () => {
      for (const store of ['meta', 'pages', 'files']) request.result.createObjectStore(store)
    }
    const late = new Promise<undefined>((resolve) => setTimeout(resolve, wait))
    const storage = await Promise.race([settled(request), late])
    // A page of a later version of this file may change the stores.
    if (storage !== undefined) storage.onversionchange = () => storage.close()
    return storage
  } catch {
    return undefined
  }
}

export async function readRecord(storage: IDBDatabase): Promise<SavedRecord | undefined> {
  return settled(storage.transaction('meta').objectStore('meta').get('record'))
}

/** Erase the saved database. The downloaded files stay. */
export async function forget(storage: IDBDatabase): Promise<void> {
  const transaction = storage.transaction(['meta', 'pages'], 'readwrite')
  transaction.objectStore('meta').clear()
  transaction.objectStore('pages').clear()
  await finished(transaction)
}

/** One downloaded file of the site by its name and content, so a reload needs no network. */
export async function readFile(
  storage: IDBDatabase,
  key: string
): Promise<ArrayBuffer | undefined> {
  return settled(storage.transaction('files').objectStore('files').get(key))
}

/** Keep some files of this build. Those that no name in `current` holds are of an earlier one. */
export async function keepFiles(
  storage: IDBDatabase,
  files: ReadonlyMap<string, ArrayBuffer>,
  current: ReadonlySet<string>
): Promise<void> {
  const transaction = storage.transaction('files', 'readwrite')
  const store = transaction.objectStore('files')
  for (const key of await settled(store.getAllKeys())) {
    if (!current.has(String(key))) store.delete(key)
  }
  for (const [key, bytes] of files) store.put(bytes, key)
  await finished(transaction)
}

const keyOf = (path: string, page: number): string => `${path}#${page}`

const gunzip = async (bytes: ArrayBuffer): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(
    await new Response(
      // SAFETY: the DOM types name the two ends of a gzip stream differently.
      new Blob([bytes])
        .stream()
        .pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array>)
    ).arrayBuffer()
  )

/** A database as files, and what the storage holds of it. */
export type Opened = {
  readonly tree: Tree
  readonly held: Digests
  /** The compressed snapshot. */
  readonly base: ArrayBuffer
  readonly record?: SavedRecord
}

export async function openSnapshot(base: ArrayBuffer): Promise<Opened> {
  const { tree, digests: held } = unpack(await gunzip(base))
  return { tree, held, base }
}

/** Read the saved database: the snapshot, with each saved page in its place. */
export async function openSaved(storage: IDBDatabase, record: SavedRecord): Promise<Opened> {
  const transaction = storage.transaction(['meta', 'pages'])
  const store = transaction.objectStore('pages')
  const [base, keys, pages] = await Promise.all([
    settled<ArrayBuffer>(transaction.objectStore('meta').get('base')),
    settled(store.getAllKeys()),
    settled<Uint8Array<ArrayBuffer>[]>(store.getAll()),
  ])
  const snapshot = await openSnapshot(base)
  const tree: Tree = new Map()
  const held: Digests = new Map()
  const replaced = new Set(record.replaced)
  for (const [path, size] of record.files) {
    const before = replaced.has(path) ? undefined : snapshot.tree.get(path)
    if (size < 0) tree.set(path, null)
    else {
      const bytes = new Uint8Array(size)
      if (before) bytes.set(before.subarray(0, size))
      tree.set(path, bytes)
      const known = before ? (snapshot.held.get(path) ?? []) : []
      held.set(
        path,
        Array.from({ length: Math.ceil(size / PAGE) }, (_, at) => known[at] ?? ZERO)
      )
    }
  }
  for (const [at, key] of keys.entries()) {
    const [path, page] = String(key).split('#')
    const bytes = tree.get(path)
    const offset = Number(page) * PAGE
    if (!bytes || offset >= bytes.length) continue
    // A page that became empty is saved as no bytes.
    const saved = pages[at].length === 0 ? new Uint8Array(PAGE) : new Uint8Array(pages[at])
    bytes.set(saved.subarray(0, bytes.length - offset), offset)
    const names = held.get(path)
    if (names !== undefined) names[Number(page)] = digest(saved)
  }
  return { tree, held, base, record }
}

/** What one save writes and erases. */
export type Changes = {
  readonly pages: ReadonlyMap<string, Uint8Array>
  readonly gone: readonly string[]
  readonly held: Digests
  readonly replaced: ReadonlySet<string>
  readonly files: readonly (readonly [string, number])[]
}

/** Compare the files with what the storage holds. `touched` says which files to read. */
export function changesOf(
  tree: Tree,
  held: Digests,
  replaced: ReadonlySet<string>,
  touched: (path: string) => boolean
): Changes {
  const pages = new Map<string, Uint8Array>()
  const gone: string[] = []
  const next: Digests = new Map()
  const fresh = new Set(replaced)
  const erase = (path: string, from: number, to: number): void => {
    for (let at = from; at < to; at += 1) gone.push(keyOf(path, at))
  }
  for (const [path, before] of held) {
    if (tree.get(path)) continue
    // A file that comes back under this name has none of these pages.
    erase(path, 0, before.length)
    fresh.add(path)
  }
  for (const [path, bytes] of tree) {
    if (bytes === null) continue
    const count = Math.ceil(bytes.length / PAGE)
    let before = held.get(path) ?? []
    if (count >= before.length && held.has(path) && !touched(path)) {
      next.set(path, before)
      continue
    }
    if (count < before.length) {
      // PostgreSQL cut the file: no later page of it may come from an earlier one.
      erase(path, 0, before.length)
      fresh.add(path)
      before = []
    }
    const names: number[] = []
    for (let at = 0; at < count; at += 1) {
      const page = pageAt(bytes, at)
      const name = digest(page)
      names.push(name)
      if (name !== (before[at] ?? ZERO)) {
        pages.set(keyOf(path, at), name === ZERO ? new Uint8Array() : page)
      }
    }
    next.set(path, names)
  }
  const files = [...tree].map(
    ([path, bytes]) => [path, bytes === null ? -1 : bytes.length] as const
  )
  return { pages, gone, held: next, replaced: fresh, files }
}

/** Another tab of this browser took the saved database over. */
export class TakenOver extends Error {}

/** Saves one database, again and again. */
export class Saver {
  readonly #storage: IDBDatabase
  readonly #base: ArrayBuffer
  readonly #writer = crypto.randomUUID()
  #held: Digests
  #replaced: ReadonlySet<string>
  #started: boolean
  #last: number

  /** `since` is when the files were put in place: a file that is older did not change. */
  constructor(
    storage: IDBDatabase,
    opened: Pick<Opened, 'held' | 'base' | 'record'>,
    since: number
  ) {
    this.#storage = storage
    this.#base = opened.base
    this.#held = opened.held
    this.#replaced = new Set(opened.record?.replaced)
    this.#started = opened.record !== undefined
    this.#last = since
  }

  /** Become the one that saves. The tab that was it before stops at its next save. */
  async claim(): Promise<void> {
    const transaction = this.#storage.transaction('meta', 'readwrite')
    transaction.objectStore('meta').put(this.#writer, 'writer')
    await finished(transaction)
  }

  /** Read what changed. Nothing may write to the database during this call, and it does not wait. */
  read(fs: FileSystem, root: string): Changes {
    const { tree, written } = readTree(fs, root)
    const last = this.#last
    this.#last = Date.now()
    return changesOf(
      tree,
      this.#held,
      this.#replaced,
      (path) => (written.get(path) ?? Number.POSITIVE_INFINITY) >= last
    )
  }

  /** Write the changes in one transaction. A save that fails leaves the one before it whole. */
  async write(...parts: Parameters<Saver['store']>): Promise<void> {
    try {
      await this.store(...parts)
    } catch (error) {
      // The next save looks at every file again.
      this.#last = Number.NEGATIVE_INFINITY
      throw error
    }
  }

  private async store(
    changes: Changes,
    origin: Origin,
    demoTime: number,
    page: PageState | undefined
  ): Promise<void> {
    const transaction = this.#storage.transaction(['meta', 'pages'], 'readwrite')
    const done = finished(transaction)
    // `finished` answers for the whole transaction, so a refused request is not a second error.
    done.catch(() => {})
    const meta = transaction.objectStore('meta')
    const pages = transaction.objectStore('pages')
    if ((await settled(meta.get('writer'))) !== this.#writer) {
      transaction.abort()
      throw new TakenOver('another tab saves this database')
    }
    if (!this.#started) {
      pages.clear()
      meta.put(this.#base, 'base')
    }
    for (const key of changes.gone) pages.delete(key)
    for (const [key, bytes] of changes.pages) pages.put(bytes, key)
    const record: SavedRecord = {
      ...origin,
      format: FORMAT,
      demoTime,
      page,
      files: changes.files,
      replaced: [...changes.replaced],
    }
    meta.put(record, 'record')
    await done
    this.#started = true
    this.#held = changes.held
    this.#replaced = changes.replaced
  }
}
